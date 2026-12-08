// Channels › Incoming (spec: flow 5): each booking revision received at the hotel, newest first,
// with its channel, reference, kind and result, and Try again on one that needs a look (after the
// mapping is fixed, say). rates.edit at the hotel, behind booking_engine; another group's or
// hotel's event is not found. Guest names show in full only to those who read reservations; Try again
// also needs reservation.manage, and is audited (channel_event.retried).
import { ORPCError } from '@orpc/server'
import {
  type ChannelEventRow,
  type ChannelIncoming,
  type ChannelIncomingInput,
  channelEventRetrySchema,
  channelIncomingInputSchema,
  pageOffset,
  RESERVATION_READERS,
} from '@vento/shared'
import { and, count, desc, eq, type SQL } from 'drizzle-orm'
import { recordAudit } from '../../audit/record.ts'
import { channelEvents } from '../../db/schema/channels.ts'
import { reservations } from '../../db/schema/reservations.ts'
import { properties } from '../../db/schema/tenancy.ts'
import { holdRatesProperty, loadRatesProperty } from '../../rates/context.ts'
import { type Access, can } from '../../tenancy/access.ts'
import { type ChannelDeps, providerOf, requireChannelsEdit } from '../context.ts'
import { processEvent } from './process.ts'

type Row = typeof channelEvents.$inferSelect

// Initials only ("A. O."), for someone who sets up channels but doesn't see bookings.
const initials = (first: string, last: string) => `${first.charAt(0)}. ${last.charAt(0)}.`

function detailsOf(deps: ChannelDeps, row: Row, seesGuests: boolean) {
  try {
    const rev = providerOf(deps.channels, row.provider).parseRevision(row.raw)
    const { firstName, lastName } = rev.guest
    return {
      guestName: seesGuests ? `${firstName} ${lastName}` : initials(firstName, lastName),
      arrival: rev.arrival,
      departure: rev.departure,
    }
  } catch {
    return { guestName: null, arrival: null, departure: null }
  }
}

export async function listIncoming(
  deps: ChannelDeps,
  access: Access,
  input: ChannelIncomingInput,
): Promise<ChannelIncoming> {
  requireChannelsEdit(access)
  const ask = channelIncomingInputSchema.parse(input)
  const hotel = await loadRatesProperty(deps.db, access, ask.propertyId)
  const filters: (SQL | undefined)[] = [
    eq(channelEvents.organizationId, access.organizationId),
    eq(channelEvents.propertyId, hotel.id),
    ask.result ? eq(channelEvents.result, ask.result) : undefined,
  ]
  const where = and(...filters)
  const [rows, [total], [zone]] = await Promise.all([
    deps.db
      .select({ event: channelEvents, number: reservations.number })
      .from(channelEvents)
      .leftJoin(
        reservations,
        and(
          eq(reservations.id, channelEvents.reservationId),
          eq(reservations.organizationId, access.organizationId),
        ),
      )
      .where(where)
      .orderBy(desc(channelEvents.receivedAt), desc(channelEvents.id))
      .limit(ask.pageSize)
      .offset(pageOffset(ask)),
    deps.db.select({ n: count() }).from(channelEvents).where(where),
    deps.db
      .select({ timeZone: properties.timeZone })
      .from(properties)
      .where(eq(properties.id, hotel.id)),
  ])
  // Guests' names and the reservation link for those who read bookings; Try again books, changes
  // or cancels, so it needs reservation.manage too.
  const seesGuests = RESERVATION_READERS.some((permission) => can(access, permission))
  const canRetry = can(access, 'rates.edit') && can(access, 'reservation.manage')
  const items: ChannelEventRow[] = rows.map(({ event, number }) => ({
    id: event.id,
    receivedAt: event.receivedAt.toISOString(),
    channelName: event.channelName,
    reference: event.channelReference,
    kind: event.kind,
    result: event.result,
    message: event.message,
    attempts: event.attempts,
    reservation:
      seesGuests && event.reservationId && number ? { id: event.reservationId, number } : null,
    ...detailsOf(deps, event, seesGuests),
    canRetry: canRetry && event.result === 'needs_look',
    retriedByName: event.retriedByName,
  }))
  return {
    items,
    page: ask.page,
    pageSize: ask.pageSize,
    total: total?.n ?? 0,
    timeZone: zone?.timeZone ?? 'Africa/Lagos',
  }
}

export async function retryEvent(
  deps: ChannelDeps,
  access: Access,
  input: { propertyId: string; eventId: string },
): Promise<{ ok: true }> {
  requireChannelsEdit(access)
  if (!can(access, 'reservation.manage')) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Trying again books the room. Ask someone who manages reservations.',
    })
  }
  const ask = channelEventRetrySchema.parse(input)
  const found = await loadRatesProperty(deps.db, access, ask.propertyId)
  await deps.db.transaction(async (tx) => {
    const hotel = await holdRatesProperty(tx, access, found.id)
    const [event] = await tx
      .select()
      .from(channelEvents)
      .where(
        and(
          eq(channelEvents.id, ask.eventId),
          eq(channelEvents.organizationId, access.organizationId),
          eq(channelEvents.propertyId, hotel.id),
        ),
      )
      .for('update')
    if (!event) throw new ORPCError('NOT_FOUND', { message: "We couldn't find that booking." })
    if (event.result !== 'needs_look') {
      throw new ORPCError('CONFLICT', {
        message: 'This one was already worked.',
        data: { code: 'NOT_NEEDS_LOOK' },
      })
    }
    await tx
      .update(channelEvents)
      .set({
        result: 'pending',
        message: null,
        attempts: 0,
        nextAttemptAt: null,
        retriedByName: access.userName,
        updatedAt: new Date(),
      })
      .where(eq(channelEvents.id, event.id))
    await recordAudit(tx, access, {
      action: 'channel_event.retried',
      entityType: 'channel_event',
      entityId: event.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { result: event.result, message: event.message },
      after: {
        result: 'pending',
        channel: event.channelName,
        reference: event.channelReference,
        kind: event.kind,
      },
    })
  })
  // Worked now, so the row shows its new result when the list reloads.
  await processEvent(deps, ask.eventId)
  return { ok: true }
}
