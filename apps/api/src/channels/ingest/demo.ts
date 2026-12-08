// "Send a demo booking" (Demo channels, local and test servers only; spec: "Behind the scenes"):
// a Channex-shaped revision is stored for the hotel exactly as a pulled one would be, then worked
// at once: a new booking 3 nights after the business date at the price the channel shows; a change
// (one night later) or cancellation of the last demo booking still standing; or a booking of the
// fullest mapped room type for more rooms than it has left, to show the overbooked alert.
import { ORPCError } from '@orpc/server'
import { addDays, type DemoBookingInput, demoBookingInputSchema } from '@vento/shared'
import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { channelEvents, channelMappings } from '../../db/schema/channels.ts'
import { reservations } from '../../db/schema/reservations.ts'
import { groupHotels } from '../../finance/context.ts'
import { rulesByNight } from '../../finance/taxes.ts'
import { demoRevision } from '../../integrations/channels/mock/bookings.ts'
import { DEMO_CHANNELS } from '../../integrations/channels/mock/provider.ts'
import { loadRatesProperty } from '../../rates/context.ts'
import { quoteStay } from '../../rates/quote.ts'
import { bookedFor, capacityOf, leftOn } from '../../reservations/locks.ts'
import { priceStay } from '../../reservations/pricing.ts'
import type { Access } from '../../tenancy/access.ts'
import { type ChannelDeps, requireChannelsEdit } from '../context.ts'
import { connectionOf } from '../settings.ts'
import { processEvent } from './process.ts'
import { storeRevisions } from './store.ts'

// Made-up guests for demos (never real people), none of them in the demo seed's own bookings.
const GUESTS = [
  { name: 'Yusuf', surname: 'Garba' },
  { name: 'Temitope', surname: 'Alabi' },
  { name: 'Obiageli', surname: 'Nwankwo' },
  { name: 'Chukwuma', surname: 'Nwosu' },
  { name: 'Hauwa', surname: 'Lawal' },
]

const digits = (n: number) =>
  Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('')

type Mapped = {
  channelId: string
  roomTypeId: string
  ratePlanId: string
  providerRoomTypeId: string
  providerRatePlanId: string
}

async function mappedRows(deps: ChannelDeps, access: Access, propertyId: string) {
  const rows = await deps.db
    .select({
      channelId: channelMappings.channelId,
      roomTypeId: channelMappings.roomTypeId,
      ratePlanId: channelMappings.ratePlanId,
      providerRoomTypeId: channelMappings.providerRoomTypeId,
      providerRatePlanId: channelMappings.providerRatePlanId,
    })
    .from(channelMappings)
    .where(
      and(
        eq(channelMappings.organizationId, access.organizationId),
        eq(channelMappings.propertyId, propertyId),
        eq(channelMappings.on, true),
        isNotNull(channelMappings.providerRoomTypeId),
        isNotNull(channelMappings.providerRatePlanId),
      ),
    )
  return rows as Mapped[]
}

// The all-in price per night the channel shows for the stay (Vento's own quote).
async function nightPrice(
  deps: ChannelDeps,
  access: Access,
  hotel: { id: string; checkInTime: string; timeZone: string },
  row: Mapped,
  arrival: string,
  departure: string,
) {
  const quote = await quoteStay(deps.db, access, {
    propertyId: hotel.id,
    roomTypeId: row.roomTypeId,
    ratePlanId: row.ratePlanId,
    arrival,
    departure,
    adults: 1,
    children: 0,
  })
  const taxHotel = (await groupHotels(deps.db, access.organizationId)).find(
    (h) => h.id === hotel.id,
  )
  if (!taxHotel) throw new ORPCError('NOT_FOUND', { message: "We couldn't find that hotel." })
  const rules = await rulesByNight(
    deps.db,
    access,
    taxHotel,
    quote.nights.map((n) => n.date),
  )
  const priced = priceStay(quote, undefined, rules, hotel, new Date())
  return priced.taxes[0]?.gross ?? '0.00'
}

// The last demo booking still standing (not cancelled), with its revision's details.
async function lastStanding(deps: ChannelDeps, access: Access, propertyId: string) {
  const [row] = await deps.db
    .select({ event: channelEvents, status: reservations.status })
    .from(channelEvents)
    .innerJoin(reservations, eq(reservations.id, channelEvents.reservationId))
    .where(
      and(
        eq(channelEvents.organizationId, access.organizationId),
        eq(channelEvents.propertyId, propertyId),
        eq(channelEvents.provider, 'demo'),
        eq(reservations.status, 'confirmed'),
      ),
    )
    .orderBy(desc(channelEvents.revisionAt), desc(channelEvents.receivedAt))
    .limit(1)
  if (!row) {
    throw new ORPCError('NOT_FOUND', {
      message: 'No demo booking to change yet. Send a new one first.',
      data: { code: 'NO_DEMO_BOOKING' },
    })
  }
  return row.event
}

// The mapped room type with the fewest rooms that can still be sold on a night in the next 30.
async function fullest(
  deps: ChannelDeps,
  access: Access,
  propertyId: string,
  from: string,
  rows: Mapped[],
) {
  const scope = { organizationId: access.organizationId, propertyId }
  const types = [...new Set(rows.map((r) => r.roomTypeId))]
  const capacity = await capacityOf(deps.db, scope, types)
  const booked = await bookedFor(deps.db, scope, types, from, addDays(from, 30))
  let best: { row: Mapped; date: string; bookable: number } | null = null
  for (const row of rows) {
    for (let i = 0; i < 30; i++) {
      const date = addDays(from, i)
      const night = leftOn(
        capacity.get(row.roomTypeId),
        booked.get(`${row.roomTypeId}:${date}`) ?? 0,
        date,
      )
      if (!best || night.bookable < best.bookable) best = { row, date, bookable: night.bookable }
    }
  }
  return best
}

// The mapped room type with the most rooms left over every night of the stay (a new demo booking
// should be taken, not overbooked).
async function roomiest(
  deps: ChannelDeps,
  access: Access,
  propertyId: string,
  arrival: string,
  departure: string,
  rows: Mapped[],
) {
  const scope = { organizationId: access.organizationId, propertyId }
  const types = [...new Set(rows.map((r) => r.roomTypeId))]
  const capacity = await capacityOf(deps.db, scope, types)
  const booked = await bookedFor(deps.db, scope, types, arrival, departure)
  let best: { row: Mapped; bookable: number } | null = null
  for (const row of rows) {
    let least = Number.POSITIVE_INFINITY
    for (let date = arrival; date < departure; date = addDays(date, 1)) {
      const night = leftOn(
        capacity.get(row.roomTypeId),
        booked.get(`${row.roomTypeId}:${date}`) ?? 0,
        date,
      )
      least = Math.min(least, night.bookable)
    }
    if (!best || least > best.bookable) best = { row, bookable: least }
  }
  return best?.row ?? null
}

export async function sendDemoBooking(
  deps: ChannelDeps,
  access: Access,
  input: DemoBookingInput,
  now = new Date(),
): Promise<{ eventId: string; reference: string }> {
  requireChannelsEdit(access)
  const ask = demoBookingInputSchema.parse(input)
  if (!deps.channels.demoAllowed) {
    throw new ORPCError('FORBIDDEN', { message: 'Demo channels are for local servers only.' })
  }
  const hotel = await loadRatesProperty(deps.db, access, ask.propertyId)
  const connection = await connectionOf(deps.db, access, hotel.id)
  if (connection?.provider !== 'demo' || !connection.connected) {
    throw new ORPCError('NOT_FOUND', { message: 'This hotel isn’t on Demo channels.' })
  }
  const rows = await mappedRows(deps, access, hotel.id)
  const first = rows[0]
  if (!first) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Map a room type to a channel first.',
      data: { code: 'NOTHING_MAPPED' },
    })
  }
  const guest = GUESTS[Math.floor(Math.random() * GUESTS.length)] ?? {
    name: 'Ada',
    surname: 'Okafor',
  }
  const contact = {
    ...guest,
    mail: `${guest.name}.${guest.surname}.${digits(4)}@guest.example`.toLowerCase(),
    phone: `+23480${digits(8)}`,
  }
  const channelName = (row: Mapped) =>
    DEMO_CHANNELS.find((c) => c.id === row.channelId)?.name ?? 'Booking.com'
  let revision: ReturnType<typeof demoRevision>
  if (ask.kind === 'new' || ask.kind === 'overbooked') {
    const target =
      ask.kind === 'overbooked'
        ? await fullest(deps, access, hotel.id, addDays(hotel.businessDate, 1), rows)
        : null
    const arrival = target?.date ?? addDays(hotel.businessDate, 3)
    const departure = addDays(arrival, ask.kind === 'overbooked' ? 1 : 2)
    const row =
      target?.row ??
      (await roomiest(deps, access, hotel.id, arrival, addDays(departure, 1), rows)) ??
      first
    revision = demoRevision({
      status: 'new',
      channelName: channelName(row),
      reference: `47${digits(8)}`,
      bookingId: crypto.randomUUID(),
      arrival,
      departure,
      providerRoomTypeId: row.providerRoomTypeId,
      providerRatePlanId: row.providerRatePlanId,
      nightPrice: await nightPrice(deps, access, hotel, row, arrival, departure),
      rooms: target ? Math.max(1, target.bookable + 1) : 1,
      guest: contact,
      paidBy: ask.kind === 'overbooked' ? 'ota' : 'hotel',
      at: now,
    })
  } else {
    const last = await lastStanding(deps, access, hotel.id)
    const raw = last.raw as {
      arrival_date: string
      departure_date: string
      customer: { name: string; surname: string; mail: string | null; phone: string | null }
      payment_collect: string | null
      rooms: { room_type_id: string; rate_plan_id: string; days: Record<string, string> }[]
    }
    const room = raw.rooms[0]
    const price = Object.values(room?.days ?? {})[0] ?? '0.00'
    const shift = ask.kind === 'modify' ? 1 : 0
    revision = demoRevision({
      status: ask.kind === 'modify' ? 'modified' : 'cancelled',
      channelName: last.channelName ?? 'Booking.com',
      reference: last.channelReference ?? '',
      bookingId: last.providerBookingId ?? crypto.randomUUID(),
      arrival: addDays(raw.arrival_date, shift),
      departure: addDays(raw.departure_date, shift),
      providerRoomTypeId: room?.room_type_id ?? null,
      providerRatePlanId: room?.rate_plan_id ?? null,
      nightPrice: price,
      rooms: raw.rooms.length,
      guest: raw.customer,
      paidBy: raw.payment_collect === 'ota' ? 'ota' : 'hotel',
      at: now,
    })
  }
  const [eventId] = await storeRevisions(deps.db, connection, [revision])
  if (!eventId) throw new Error('demo revision not stored')
  await processEvent(deps, eventId, now)
  return { eventId, reference: revision.summary.channelReference ?? '' }
}
