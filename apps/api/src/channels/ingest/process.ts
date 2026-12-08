// The channels.ingest job's work (spec: "Main path", "Jobs"): one stored revision, in one
// transaction holding its row and a lock on its booking's reference (so the revisions of one booking
// are worked one at a time, in the provider's order), then the provider is told. A reason a person
// must act on ("Needs a look") is recorded with a notification; our own failures are retried at 1,
// 5 and 15 minutes, then need a look too. A booking taken wakes the changes that came before it.
import { ORPCError } from '@orpc/server'
import { CHANNEL_INGEST_RETRY_MINUTES, type ChannelEventResult } from '@vento/shared'
import { and, asc, eq, isNull, notInArray, sql } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { isUniqueViolation } from '../../db/errors.ts'
import { channelConnections, channelEvents } from '../../db/schema/channels.ts'
import { guests, reservations } from '../../db/schema/reservations.ts'
import { roomTypes } from '../../db/schema/rooms.ts'
import { RevisionUnreadable } from '../../integrations/channels/provider.ts'
import { notifyInEvent } from '../../notifications/notify.ts'
import { reportError } from '../../observability/errors.ts'
import { logger } from '../../observability/log.ts'
import { openSecret } from '../../paystack/secrets.ts'
import type { Tx } from '../../reservations/context.ts'
import { loadFeatures } from '../../tenancy/access.ts'
import { type ChannelDeps, nudgePush, providerOf } from '../context.ts'
import { type Applied, applyRevision, NeedsLook } from './apply.ts'
import { channelAccess } from './store.ts'

export const WENT_WRONG = 'Something went wrong taking this booking. Try again.'

const OPEN: ChannelEventResult[] = ['pending', 'waiting']
const FINAL_NOT: ChannelEventResult[] = ['pending', 'waiting']

// Errors that pass: night audit closing the day, the booking changed at the desk meanwhile, or a
// twin that raced this one. Tried again later.
const TRANSIENT = new Set(['NIGHT_AUDIT_CLOSING', 'RESERVATION_CHANGED', 'IDEMPOTENCY_CONFLICT'])

type Event = typeof channelEvents.$inferSelect

async function lockEvent(tx: Tx, eventId: string): Promise<Event | null> {
  const [event] = await tx
    .select()
    .from(channelEvents)
    .where(eq(channelEvents.id, eventId))
    .for('update')
  if (!event || !OPEN.includes(event.result)) return null
  // One booking's revisions one at a time (a cancel can't overtake its booking).
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`channel-ref:${event.propertyId}:${event.channelName ?? ''}:${event.channelReference ?? event.id}`}, 0))`,
  )
  return event
}

async function record(tx: Tx, event: Event, outcome: Applied, now: Date, attempt = true) {
  await tx
    .update(channelEvents)
    .set({
      result: outcome.result,
      message: outcome.message,
      reservationId: outcome.reservationId ?? event.reservationId,
      processedAt: outcome.result === 'waiting' ? null : now,
      attempts: attempt ? event.attempts + 1 : event.attempts,
      nextAttemptAt: null,
      updatedAt: now,
    })
    .where(eq(channelEvents.id, event.id))
}

async function guestPhone(tx: Tx, reservationId: string) {
  const [row] = await tx
    .select({ phone: guests.phone })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .where(eq(reservations.id, reservationId))
  return row?.phone ?? null
}

// The desk hears of a booking taken; the GM and desk of one the hotel had no room for.
async function tell(tx: Tx, event: Event, outcome: Applied) {
  const scope = { organizationId: event.organizationId, propertyId: event.propertyId }
  const name = event.channelName ?? 'A channel'
  // An overbooked one gets its own alert below, not this one as well.
  if (outcome.booked && outcome.reservationId && outcome.result !== 'overbooked') {
    const [stay] = await tx
      .select({ arrival: reservations.arrival, departure: reservations.departure })
      .from(reservations)
      .where(eq(reservations.id, outcome.reservationId))
    if (stay) {
      await notifyInEvent(tx, {
        ...scope,
        eventKey: `channel-booking:${outcome.reservationId}`,
        subject: {
          kind: 'channel_booking_received',
          reservationId: outcome.reservationId,
          number: outcome.booked.number,
          channelName: name,
          guestName: outcome.booked.guestName,
          arrival: stay.arrival,
          departure: stay.departure,
        },
      })
    }
  }
  if (outcome.result === 'overbooked' && outcome.reservationId) {
    const [row] = await tx
      .select({
        number: reservations.number,
        arrival: reservations.arrival,
        departure: reservations.departure,
        first: guests.firstName,
        last: guests.lastName,
      })
      .from(reservations)
      .innerJoin(guests, eq(guests.id, reservations.guestId))
      .where(eq(reservations.id, outcome.reservationId))
    const typeName =
      outcome.over?.[0]?.roomTypeName ??
      (await overTypeName(tx, event.propertyId, outcome.reservationId))
    if (row) {
      await notifyInEvent(tx, {
        ...scope,
        eventKey: `channel-overbooked:${outcome.reservationId}:${event.id}`,
        subject: {
          kind: 'channel_overbooked',
          reservationId: outcome.reservationId,
          number: row.number,
          channelName: name,
          reference: event.channelReference ?? '',
          roomTypeName: typeName,
          guestName: `${row.first} ${row.last}`,
          guestPhone: await guestPhone(tx, outcome.reservationId),
          arrival: row.arrival,
          departure: row.departure,
        },
      })
    }
  }
  if (outcome.result === 'needs_look') {
    await notifyInEvent(tx, {
      ...scope,
      eventKey: `channel-event:${event.id}:${event.attempts}`,
      subject: {
        kind: 'channel_booking_needs_look',
        eventId: event.id,
        channelName: event.channelName,
        reference: event.channelReference,
        message: outcome.message ?? WENT_WRONG,
      },
    })
  }
}

async function overTypeName(tx: Tx, propertyId: string, reservationId: string) {
  const [row] = await tx
    .select({ name: roomTypes.name })
    .from(roomTypes)
    .where(
      and(
        eq(roomTypes.propertyId, propertyId),
        sql`${roomTypes.id} in (select room_type_id from stays where reservation_id = ${reservationId} and status = 'confirmed')`,
      ),
    )
    .limit(1)
  return row?.name ?? 'room'
}

// The work, in one transaction. Returns null when someone else already worked it.
async function work(deps: ChannelDeps, eventId: string, now: Date): Promise<Event | null> {
  return deps.db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId)
    if (!event) return null
    const [connection] = await tx
      .select()
      .from(channelConnections)
      .where(eq(channelConnections.id, event.connectionId))
    let outcome: Applied
    if (!connection?.connected) {
      outcome = needsLook("This hotel isn't connected to channels. Connect it, then Try again.")
    } else {
      const provider = providerOf(deps.channels, connection.provider)
      const features = await loadFeatures(
        tx,
        event.organizationId,
        deps.channels.allFeatures ?? false,
      )
      if (!features.includes('booking_engine') || !features.includes('front_desk')) {
        outcome = needsLook('Channels are switched off for this group.')
      } else {
        try {
          const rev = provider.parseRevision(event.raw)
          const access = channelAccess(
            event.organizationId,
            event.propertyId,
            features,
            rev.channelName,
          )
          // A savepoint: a reason to look rolls back only the attempt, and is recorded below.
          outcome = await tx.transaction((inner) =>
            applyRevision(inner, access, event, rev, now, (raw) => provider.parseRevision(raw)),
          )
        } catch (error) {
          const reason = lookReason(error)
          if (reason === null) throw error
          outcome = needsLook(reason)
        }
      }
    }
    await record(tx, event, outcome, now)
    await tell(tx, event, outcome)
    return { ...event, result: outcome.result, reservationId: outcome.reservationId }
  })
}

const needsLook = (message: string): Applied => ({
  result: 'needs_look',
  message,
  reservationId: null,
})

// The words a person acts on, or null for a failure of ours (retried).
function lookReason(error: unknown): string | null {
  if (error instanceof NeedsLook || error instanceof RevisionUnreadable) return error.message
  if (error instanceof ORPCError) {
    const code = (error.data as { code?: string } | undefined)?.code ?? ''
    if (TRANSIENT.has(code)) return null
    if (error.status >= 400 && error.status < 500) return error.message
  }
  return null
}

async function retryLater(deps: ChannelDeps, eventId: string, error: unknown, now: Date) {
  // A twin of the booking raced this one in: it is there now, so the next try finds it.
  if (!isUniqueViolation(error) && !(error instanceof ORPCError))
    reportError(error, 'channels.ingest')
  await deps.db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId)
    if (!event) return
    const attempts = event.attempts + 1
    const wait = CHANNEL_INGEST_RETRY_MINUTES[attempts - 1]
    if (wait === undefined) {
      const outcome = needsLook(WENT_WRONG)
      await record(tx, event, outcome, now)
      await tell(tx, event, outcome)
      return
    }
    await tx
      .update(channelEvents)
      .set({
        attempts,
        nextAttemptAt: new Date(now.getTime() + wait * 60_000),
        updatedAt: now,
      })
      .where(eq(channelEvents.id, eventId))
  })
}

// Tells the provider each worked revision of the connection not yet acknowledged. A failure is
// logged and tried again on the next pull.
export async function ackWorked(deps: ChannelDeps, connectionId: string, now = new Date()) {
  const [connection] = await deps.db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
  if (!connection?.connected) return
  const rows = await deps.db
    .select({ id: channelEvents.id, revisionId: channelEvents.providerRevisionId })
    .from(channelEvents)
    .where(
      and(
        eq(channelEvents.organizationId, connection.organizationId),
        eq(channelEvents.connectionId, connection.id),
        isNull(channelEvents.ackedAt),
        notInArray(channelEvents.result, FINAL_NOT),
      ),
    )
    .orderBy(asc(channelEvents.revisionAt))
    .limit(200)
  const provider = providerOf(deps.channels, connection.provider)
  const apiKey = connection.apiKeySealed ? openSecret(connection.apiKeySealed) : ''
  for (const row of rows) {
    try {
      await provider.ackRevision(
        { providerPropertyId: connection.providerPropertyId, apiKey },
        row.revisionId,
      )
    } catch (error) {
      logger.warn({ connectionId: connection.id }, 'Channel revision not acknowledged yet')
      reportError(error, 'channels.ack')
      return
    }
    await deps.db
      .update(channelEvents)
      .set({ ackedAt: now, updatedAt: now })
      .where(eq(channelEvents.id, row.id))
  }
}

// Works one stored revision; then wakes the changes that waited for its booking, tells the provider
// and pushes the hotel's availability (an overbooking closes those nights at once).
export async function processEvent(
  deps: ChannelDeps,
  eventId: string,
  now = new Date(),
): Promise<ChannelEventResult | null> {
  let done: Event | null
  try {
    done = await work(deps, eventId, now)
  } catch (error) {
    await retryLater(deps, eventId, error, now)
    return 'pending'
  }
  if (!done) return null
  if (done.kind === 'new' && (done.result === 'taken' || done.result === 'overbooked')) {
    for (const waiting of await waitingFor(deps, done)) {
      await processEvent(deps, waiting, now)
    }
  }
  if (done.result !== 'waiting' && done.result !== 'pending') {
    await ackWorked(deps, done.connectionId, now)
  }
  if (done.result === 'overbooked' || done.result === 'taken')
    nudgePush(deps.queue, done.propertyId)
  return done.result
}

async function waitingFor(deps: ChannelDeps, event: Event): Promise<string[]> {
  if (!event.channelName || !event.channelReference) return []
  const rows = await deps.db
    .select({ id: channelEvents.id })
    .from(channelEvents)
    .where(
      and(
        eq(channelEvents.organizationId, event.organizationId),
        eq(channelEvents.propertyId, event.propertyId),
        eq(channelEvents.channelName, event.channelName),
        eq(channelEvents.channelReference, event.channelReference),
        eq(channelEvents.result, 'waiting'),
      ),
    )
    .orderBy(asc(channelEvents.revisionAt))
  return rows.map((row) => row.id)
}

// Stored revisions due to be worked at a hotel: pending ones whose retry time has come, and
// changes that have waited for their booking long enough to need a look.
export async function dueEvents(
  db: Pick<Database, 'select'>,
  scope: { organizationId: string; propertyId: string },
  now: Date,
  waitMinutes: number,
): Promise<string[]> {
  const rows = await db
    .select({ id: channelEvents.id })
    .from(channelEvents)
    .where(
      and(
        eq(channelEvents.organizationId, scope.organizationId),
        eq(channelEvents.propertyId, scope.propertyId),
        sql`(
          (${channelEvents.result} = 'pending' and (${channelEvents.nextAttemptAt} is null or ${channelEvents.nextAttemptAt} <= ${now}))
          or (${channelEvents.result} = 'waiting' and ${channelEvents.receivedAt} <= ${new Date(now.getTime() - waitMinutes * 60_000)})
        )`,
      ),
    )
    .orderBy(asc(channelEvents.revisionAt))
    .limit(100)
  return rows.map((row) => row.id)
}
