// Working one stored revision into Vento (spec: "Main path"), inside the caller's transaction and
// under its lock on the booking's reference: a new booking through the desk's booking service, a
// change through modify, a cancellation through cancel, each as the channel ("Booking.com"). Older
// revisions are ignored; a change or cancellation is never applied to a booking that has ended or
// is in house; anything Vento can't place (an unmapped room, another currency, no guest contact) is
// left for a person, never guessed. Returns what happened; the caller records it.
import {
  addDays,
  CHANNEL_WAIT_MINUTES,
  type ChannelEventResult,
  dec,
  newId,
  nightsBetween,
} from '@vento/shared'
import { and, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm'
import { guestChoice } from '../../booking-site/confirm.ts'
import { channelEvents, channelMappings } from '../../db/schema/channels.ts'
import { reservations, stays } from '../../db/schema/reservations.ts'
import type { BookingRevision, RevisionRoom } from '../../integrations/channels/provider.ts'
import { bookInTx, type CreateInput } from '../../reservations/book.ts'
import { cancelReservation } from '../../reservations/change/end.ts'
import { type Loaded, loadForChange, versionOf } from '../../reservations/change/load.ts'
import { modifyReservation } from '../../reservations/change/modify.ts'
import type { Tx } from '../../reservations/context.ts'
import type { OverNight } from '../../reservations/overbooked.ts'
import type { Access } from '../../tenancy/access.ts'

export type Applied = {
  result: ChannelEventResult
  message: string | null
  reservationId: string | null
  // A booking taken now (for "New Booking.com booking") and nights it is short.
  booked?: { number: string; guestName: string } | undefined
  over?: OverNight[] | undefined
}

// Something a person has to look at, with the reason in their words.
export class NeedsLook extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NeedsLook'
  }
}

type Event = typeof channelEvents.$inferSelect
type Mapped = { roomTypeId: string; ratePlanId: string }

const range = (from: string, to: string) =>
  Array.from({ length: nightsBetween(from, to) }, (_, i) => addDays(from, i))

// Our room type and plan for the provider's: any mapping row with both ids (whichever channel),
// never a guess.
async function mapRoom(tx: Tx, event: Event, room: RevisionRoom): Promise<Mapped> {
  if (!room.providerRoomTypeId || !room.providerRatePlanId) {
    throw new NeedsLook(
      "The channel manager didn't say which room type or rate it was for. Map it in Channex, then Try again.",
    )
  }
  const [row] = await tx
    .select({ roomTypeId: channelMappings.roomTypeId, ratePlanId: channelMappings.ratePlanId })
    .from(channelMappings)
    .where(
      and(
        eq(channelMappings.organizationId, event.organizationId),
        eq(channelMappings.propertyId, event.propertyId),
        eq(channelMappings.providerRoomTypeId, room.providerRoomTypeId),
        eq(channelMappings.providerRatePlanId, room.providerRatePlanId),
      ),
    )
    .orderBy(sql`${channelMappings.on} desc`)
    .limit(1)
  if (!row) {
    throw new NeedsLook(
      'Room type or rate not mapped in Vento. Map it on Channels › Setup, then Try again.',
    )
  }
  return row
}

// Each night of the room with the channel's price, above 0.
function pricesOf(room: RevisionRoom): Map<string, string> {
  const prices = new Map(room.nights.map((n) => [n.date, n.price]))
  for (const date of range(room.arrival, room.departure)) {
    const price = prices.get(date)
    if (!price || dec(price).lessThanOrEqualTo(0)) {
      throw new NeedsLook(`No price for the night of ${date}.`)
    }
  }
  return prices
}

export async function findBooking(
  tx: Tx,
  event: Pick<Event, 'organizationId' | 'propertyId'>,
  rev: BookingRevision,
) {
  const [row] = await tx
    .select({
      id: reservations.id,
      number: reservations.number,
      status: reservations.status,
      revisionAt: reservations.channelRevisionAt,
      overbooked: reservations.overbooked,
    })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, event.organizationId),
        eq(reservations.propertyId, event.propertyId),
        eq(reservations.channelName, rev.channelName),
        eq(reservations.channelReference, rev.channelReference),
      ),
    )
  return row ?? null
}

type Found = NonNullable<Awaited<ReturnType<typeof findBooking>>>

function requireChangeable(found: Found) {
  if (found.status === 'checked_in') {
    throw new NeedsLook('The guest already checked in. Change it at the desk if needed.')
  }
  if (found.status === 'checked_out') throw new NeedsLook('The guest already checked out.')
  if (found.status === 'no_show') throw new NeedsLook('The booking was marked no-show.')
}

async function stamp(tx: Tx, reservationId: string, rev: BookingRevision) {
  await tx
    .update(reservations)
    .set({
      channelRevisionAt: rev.revisionAt,
      ...(rev.paidBy ? { channelPaidBy: rev.paidBy } : {}),
      updatedAt: new Date(),
    })
    .where(eq(reservations.id, reservationId))
}

async function takeNew(
  tx: Tx,
  access: Access,
  event: Event,
  rev: BookingRevision,
): Promise<Applied> {
  // Cancelled on the channel before the booking itself got here: nothing to make.
  const [cancelledLater] = await tx
    .select({ id: channelEvents.id })
    .from(channelEvents)
    .where(
      and(
        eq(channelEvents.propertyId, event.propertyId),
        eq(channelEvents.channelName, rev.channelName),
        eq(channelEvents.channelReference, rev.channelReference),
        eq(channelEvents.kind, 'cancelled'),
        gt(channelEvents.revisionAt, rev.revisionAt),
      ),
    )
    .limit(1)
  if (cancelledLater) {
    return {
      result: 'ignored_older',
      message: `Cancelled on ${rev.channelName} before it reached Vento.`,
      reservationId: null,
    }
  }
  if (rev.rooms.length === 0) throw new NeedsLook('The booking has no rooms.')
  const stays = []
  const prices = []
  for (const room of rev.rooms) {
    const mapped = await mapRoom(tx, event, room)
    prices.push(pricesOf(room))
    stays.push({
      roomTypeId: mapped.roomTypeId,
      ratePlanId: mapped.ratePlanId,
      arrival: room.arrival,
      departure: room.departure,
      adults: room.adults,
      children: room.children,
      quoteHash: 'channel',
    })
  }
  if (!rev.guest.phone && !rev.guest.email) {
    throw new NeedsLook(
      'The channel sent no phone or email for the guest. Add the booking at the desk.',
    )
  }
  const guest = await guestChoice(tx, event.organizationId, {
    firstName: rev.guest.firstName,
    lastName: rev.guest.lastName,
    phone: rev.guest.phone ?? undefined,
    email: rev.guest.email ?? undefined,
  })
  const input = {
    // The stored revision's id: one booking per revision, whatever happens.
    idempotencyKey: event.id,
    propertyId: event.propertyId,
    guest,
    source: 'ota',
    notes: rev.notes ?? '',
    stays,
  } as CreateInput
  const booked = await bookInTx(tx, access, input, {
    trustQuote: true,
    channel: {
      name: rev.channelName,
      reference: rev.channelReference,
      paidBy: rev.paidBy,
      revisionId: rev.providerRevisionId,
      revisionAt: rev.revisionAt,
      prices,
    },
  })
  const over = booked.over ?? []
  return {
    result: over.length ? 'overbooked' : 'taken',
    message: null,
    reservationId: booked.id,
    booked: { number: booked.number, guestName: `${rev.guest.firstName} ${rev.guest.lastName}` },
    over,
  }
}

// The channel's own room, compared as the channel sent it (its ids, dates, party and prices).
const roomKey = (room: RevisionRoom) =>
  JSON.stringify([
    room.providerRoomTypeId,
    room.providerRatePlanId,
    room.arrival,
    room.departure,
    room.adults,
    room.children,
    room.nights.map((n) => [n.date, dec(n.price).toFixed(2)]),
  ])

// The revision last applied to this booking, parsed, to see what the channel itself changed
// (null when there is none or it can no longer be read, e.g. its guest details were purged).
async function previousRevision(
  tx: Tx,
  event: Event,
  rev: BookingRevision,
  parse: (raw: unknown) => BookingRevision,
): Promise<BookingRevision | null> {
  const [row] = await tx
    .select({ raw: channelEvents.raw })
    .from(channelEvents)
    .where(
      and(
        eq(channelEvents.organizationId, event.organizationId),
        eq(channelEvents.propertyId, event.propertyId),
        eq(channelEvents.channelName, rev.channelName),
        eq(channelEvents.channelReference, rev.channelReference),
        inArray(channelEvents.result, ['taken', 'overbooked']),
        lt(channelEvents.revisionAt, rev.revisionAt),
      ),
    )
    .orderBy(desc(channelEvents.revisionAt))
    .limit(1)
  if (!row?.raw) return null
  try {
    return parse(row.raw)
  } catch {
    return null
  }
}

type Live = Loaded['stays'][number]
type Pair = { stay: Live; room: RevisionRoom; mapped: Mapped }

// Each room of the revision with the stay it changes: first the stays already on that room type and
// those dates, then, when exactly one room and one stay are left over, those two. Anything else is
// ambiguous and left for a person, never paired by position.
export function pairRooms(
  live: readonly Live[],
  rooms: readonly { room: RevisionRoom; mapped: Mapped }[],
): Pair[] | null {
  const left = [...live].sort((a, b) => a.id.localeCompare(b.id))
  const pairs: Pair[] = []
  const unpaired: { room: RevisionRoom; mapped: Mapped }[] = []
  for (const item of rooms) {
    const at = left.findIndex(
      (stay) =>
        stay.roomTypeId === item.mapped.roomTypeId &&
        stay.arrival === item.room.arrival &&
        stay.departure === item.room.departure,
    )
    if (at === -1) {
      unpaired.push(item)
      continue
    }
    const [stay] = left.splice(at, 1)
    if (stay) pairs.push({ stay, ...item })
  }
  if (unpaired.length === 0) return pairs
  const [onlyStay] = left
  const [onlyRoom] = unpaired
  if (left.length !== 1 || unpaired.length !== 1 || !onlyStay || !onlyRoom) return null
  return [...pairs, { stay: onlyStay, ...onlyRoom }]
}

async function applyChange(
  tx: Tx,
  access: Access,
  event: Event,
  rev: BookingRevision,
  found: Found,
  parse: (raw: unknown) => BookingRevision,
): Promise<Applied> {
  requireChangeable(found)
  const loaded = await loadForChange(tx, access, found.id)
  const live = loaded.stays.filter((stay) => stay.status === 'confirmed')
  if (live.length !== rev.rooms.length) {
    throw new NeedsLook(
      `${rev.channelName} now has ${rev.rooms.length} room(s) on this booking and Vento ${live.length}. Change it at the desk.`,
    )
  }
  // What the channel itself changed, compared like with like (its own prices, all-in, against its
  // own last ones, never against Vento's prices before taxes): rooms it sent again unchanged are
  // left as they are, even if the desk has moved them since.
  const previous = await previousRevision(tx, event, rev, parse)
  const before = new Map<string, number>()
  for (const room of previous?.rooms ?? []) {
    before.set(roomKey(room), (before.get(roomKey(room)) ?? 0) + 1)
  }
  const changed: RevisionRoom[] = []
  for (const room of rev.rooms) {
    const seen = before.get(roomKey(room)) ?? 0
    if (previous && seen > 0) before.set(roomKey(room), seen - 1)
    else changed.push(room)
  }
  if (changed.length === 0) return outcomeOf(tx, found.id)
  const mapped = []
  for (const room of rev.rooms) mapped.push({ room, mapped: await mapRoom(tx, event, room) })
  const pairs = pairRooms(live, mapped)
  if (!pairs) {
    throw new NeedsLook(
      `${rev.channelName} changed more than one room on this booking and Vento can't tell which is which. Change it at the desk.`,
    )
  }
  for (const { stay, room, mapped: target } of pairs) {
    if (!changed.includes(room)) continue
    const prices = pricesOf(room)
    await modifyReservation(
      tx,
      access,
      {
        reservationId: found.id,
        stayId: stay.id,
        // Read again: an earlier room's change in this loop moved the reservation's version.
        version: await stayVersion(tx, stay.id),
        arrival: room.arrival,
        departure: room.departure,
        roomTypeId: target.roomTypeId,
        adults: room.adults,
        children: room.children,
        idempotencyKey: newId(),
        changeHash: 'channel',
      },
      {
        channel: {
          name: rev.channelName,
          reference: rev.channelReference,
          revisionId: rev.providerRevisionId,
          prices,
        },
      },
    )
  }
  return outcomeOf(tx, found.id)
}

async function stayVersion(tx: Tx, stayId: string): Promise<number> {
  const [row] = await tx.select({ version: stays.version }).from(stays).where(eq(stays.id, stayId))
  return row?.version ?? 0
}

async function outcomeOf(tx: Tx, reservationId: string): Promise<Applied> {
  const [after] = await tx
    .select({ overbooked: reservations.overbooked })
    .from(reservations)
    .where(eq(reservations.id, reservationId))
  return {
    result: after?.overbooked ? 'overbooked' : 'taken',
    message: null,
    reservationId,
  }
}

async function applyCancel(
  tx: Tx,
  access: Access,
  rev: BookingRevision,
  found: Found,
): Promise<Applied> {
  requireChangeable(found)
  const loaded = await loadForChange(tx, access, found.id)
  await cancelReservation(
    tx,
    access,
    {
      idempotencyKey: newId(),
      reservationId: found.id,
      version: versionOf(loaded),
      reason: 'other',
      reasonText: `Cancelled by ${rev.channelName}`.slice(0, 200),
    },
    // The OTA keeps its own penalty, if any.
    { noPenalty: true },
  )
  return { result: 'taken', message: null, reservationId: found.id }
}

export async function applyRevision(
  tx: Tx,
  access: Access,
  event: Event,
  rev: BookingRevision,
  now: Date,
  // The provider's parser, to read the revision applied before this one.
  parse: (raw: unknown) => BookingRevision,
): Promise<Applied> {
  if (rev.currency !== 'NGN') {
    throw new NeedsLook(`In ${rev.currency}: Vento takes channel bookings in naira only for now.`)
  }
  const found = await findBooking(tx, event, rev)
  if (found?.revisionAt && rev.revisionAt <= found.revisionAt) {
    return { result: 'ignored_older', message: null, reservationId: found.id }
  }
  if (found?.status === 'cancelled') {
    return {
      result: 'ignored_older',
      message: 'Already cancelled in Vento.',
      reservationId: found.id,
    }
  }
  let applied: Applied
  if (rev.kind === 'new') {
    applied = found
      ? await applyChange(tx, access, event, rev, found, parse)
      : await takeNew(tx, access, event, rev)
  } else if (rev.kind === 'modified') {
    if (!found) {
      // Before its booking: kept until the booking comes, then a person looks.
      const waited = now.getTime() - event.receivedAt.getTime()
      if (waited < CHANNEL_WAIT_MINUTES * 60_000) {
        return { result: 'waiting', message: null, reservationId: null }
      }
      throw new NeedsLook(
        `The booking itself never reached Vento. Add it at the desk with ${rev.channelName} reference ${rev.channelReference}.`,
      )
    }
    applied = await applyChange(tx, access, event, rev, found, parse)
  } else {
    if (!found) return { result: 'ignored_unknown', message: null, reservationId: null }
    applied = await applyCancel(tx, access, rev, found)
  }
  if (applied.reservationId && applied.result !== 'ignored_older') {
    await stamp(tx, applied.reservationId, rev)
  }
  return applied
}
