// The push (spec: "Main path", "Behind the scenes"): `channels.push` for one hotel, at most once per
// CHANNEL_DEBOUNCE_SECONDS (pg-boss debounce keyed by the hotel). It claims every pending change, a
// requested full resync and any failed push due again, coalesces their nights per room type and
// kind, reads the current values after commit (ari.ts) and sends one batch through the provider.
// The outcome is written to the sync log: Sent (and earlier failures it covered marked "Covered by a
// later push"), or Retrying at 1, 5, 15 and 60 minutes then hourly for 24 hours (then Failed). After
// CHANNEL_ALERT_AFTER failed attempts in a row the GM and revenue managers are told, once, until a
// push succeeds. No provider call happens inside a transaction.
import {
  addDays,
  CHANNEL_ALERT_AFTER,
  CHANNEL_LOG_DAYS,
  CHANNEL_WINDOW_DAYS,
  calendarDateIn,
  nextRetryAt,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm'
import {
  ariChanges,
  channelConnections,
  channelPushes,
  type PushRange,
} from '../db/schema/channels.ts'
import { properties } from '../db/schema/tenancy.ts'
import {
  ChannelProviderRejected,
  ChannelProviderUnavailable,
} from '../integrations/channels/provider.ts'
import { notify } from '../notifications/notify.ts'
import { reportError } from '../observability/errors.ts'
import { openSecret } from '../paystack/secrets.ts'
import { loadFeatures } from '../tenancy/access.ts'
import { clip, readAri } from './ari.ts'
import { type ChannelDeps, providerOf } from './context.ts'

// A push job that died mid-way leaves `pushingSince`; after this long another may go.
const STALE_CLAIM_MS = 5 * 60_000

export type PushOutcome = 'sent' | 'failed' | 'idle' | 'busy' | 'off'

// The window every push covers: from the business date, CHANNEL_WINDOW_DAYS nights.
export const windowFrom = (businessDate: string) => ({
  from: businessDate,
  to: addDays(businessDate, CHANNEL_WINDOW_DAYS - 1),
})

// Nights per (kind, room type, plan) merged where they overlap or touch.
export function coalesce(ranges: readonly PushRange[]): PushRange[] {
  const groups = new Map<string, PushRange[]>()
  for (const range of ranges) {
    const key = `${range.kind}:${range.roomTypeId ?? '*'}:${range.ratePlanId ?? '*'}`
    groups.set(key, [...(groups.get(key) ?? []), range])
  }
  const out: PushRange[] = []
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => a.from.localeCompare(b.from))
    let open: PushRange | undefined
    for (const range of sorted) {
      if (open && range.from <= addDays(open.to, 1)) {
        if (range.to > open.to) open.to = range.to
        continue
      }
      if (open) out.push(open)
      open = { ...range }
    }
    if (open) out.push(open)
  }
  return out
}

// Whether every night `small` holds (within the window) was sent by `big`.
export function covers(
  big: readonly PushRange[],
  small: readonly PushRange[],
  window: { from: string; to: string },
): boolean {
  return clip(small, window).every((s) =>
    big.some(
      (b) =>
        b.kind === s.kind &&
        (b.roomTypeId === null || b.roomTypeId === s.roomTypeId) &&
        (b.ratePlanId === null || b.ratePlanId === s.ratePlanId) &&
        b.from <= s.from &&
        b.to >= s.to,
    ),
  )
}

// Every night of every kind, for a full resync.
export const everything = (window: { from: string; to: string }): PushRange[] =>
  (['availability', 'rates', 'restrictions'] as const).map((kind) => ({
    kind,
    roomTypeId: null,
    ratePlanId: null,
    ...window,
  }))

function messageOf(error: unknown): string {
  if (error instanceof ChannelProviderRejected || error instanceof ChannelProviderUnavailable) {
    return error.message
  }
  reportError(error, 'channels.push')
  return error instanceof Error && error.message
    ? error.message
    : 'Something went wrong sending to channels.'
}

type Claim = {
  connection: typeof channelConnections.$inferSelect
  pushIds: string[]
  mainId: string | null
  ranges: PushRange[]
  window: { from: string; to: string }
  today: string
}

async function claim(
  deps: ChannelDeps,
  propertyId: string,
  now: Date,
): Promise<Claim | Exclude<PushOutcome, 'sent' | 'failed'>> {
  return deps.db.transaction(async (tx) => {
    const [connection] = await tx
      .select()
      .from(channelConnections)
      .where(eq(channelConnections.propertyId, propertyId))
      .for('update')
    if (!connection) return 'idle'
    const scope = { organizationId: connection.organizationId, propertyId }
    if (!connection.connected) {
      // Changes written just before Disconnect: nothing will send them.
      await tx
        .delete(ariChanges)
        .where(and(eq(ariChanges.propertyId, propertyId), isNull(ariChanges.pushId)))
      return 'off'
    }
    if (
      connection.pushingSince &&
      now.getTime() - connection.pushingSince.getTime() < STALE_CLAIM_MS
    ) {
      return 'busy'
    }
    const features = await loadFeatures(
      tx,
      scope.organizationId,
      deps.channels.allFeatures ?? false,
    )
    if (!features.includes('booking_engine')) return 'off'
    if (connection.provider === 'demo' && !deps.channels.demoAllowed) return 'off'
    const [hotel] = await tx
      .select({ businessDate: properties.businessDate, timeZone: properties.timeZone })
      .from(properties)
      .where(eq(properties.id, propertyId))
    if (!hotel) return 'idle'
    const window = windowFrom(hotel.businessDate)

    const pending = await tx
      .select()
      .from(ariChanges)
      .where(and(eq(ariChanges.propertyId, propertyId), isNull(ariChanges.pushId)))
      .orderBy(asc(ariChanges.createdAt))
      .for('update', { skipLocked: true })
    const open = await tx
      .select()
      .from(channelPushes)
      .where(
        and(
          eq(channelPushes.propertyId, propertyId),
          or(
            eq(channelPushes.status, 'queued'),
            and(eq(channelPushes.status, 'retrying'), lte(channelPushes.nextAttemptAt, now)),
            // A push left Sending by a worker that died: tried again.
            eq(channelPushes.status, 'sending'),
          ),
        ),
      )
      .orderBy(asc(channelPushes.createdAt))
      .for('update')
    if (pending.length === 0 && open.length === 0) return 'idle'

    const resyncs = open.filter((row) => row.status === 'queued' && row.kind === 'full_resync')
    const others = open.filter((row) => !resyncs.includes(row))
    const [resync, ...extraResyncs] = resyncs
    const changeRanges = coalesce(
      pending.map((row) => ({
        kind: row.kind,
        roomTypeId: row.roomTypeId,
        ratePlanId: row.ratePlanId,
        from: row.fromDate,
        to: row.toDate,
      })),
    )
    let mainId: string | null = resync?.id ?? null
    if (!resync && pending.length > 0) {
      const clipped = clip(changeRanges, window)
      const [created] = await tx
        .insert(channelPushes)
        .values({
          ...scope,
          connectionId: connection.id,
          kind: 'change',
          status: 'sending',
          ranges: changeRanges,
          fromDate: clipped.reduce<string | null>(
            (low, r) => (!low || r.from < low ? r.from : low),
            null,
          ),
          toDate: clipped.reduce<string | null>(
            (high, r) => (!high || r.to > high ? r.to : high),
            null,
          ),
        })
        .returning({ id: channelPushes.id })
      mainId = created?.id ?? null
    }
    if (mainId && pending.length > 0) {
      await tx
        .update(ariChanges)
        .set({ pushId: mainId, updatedAt: now })
        .where(
          inArray(
            ariChanges.id,
            pending.map((row) => row.id),
          ),
        )
    }
    // A full resync's nights are fixed when it goes: the window from today's business date.
    if (resync) {
      await tx
        .update(channelPushes)
        .set({ ranges: everything(window), fromDate: window.from, toDate: window.to })
        .where(eq(channelPushes.id, resync.id))
    }
    // Two resyncs asked for at once: the first sends, the others are covered by it.
    if (resync && extraResyncs.length > 0) {
      await tx
        .update(channelPushes)
        .set({ status: 'covered', coveredById: resync.id, finishedAt: now, updatedAt: now })
        .where(
          inArray(
            channelPushes.id,
            extraResyncs.map((row) => row.id),
          ),
        )
    }
    const pushIds = [...(mainId ? [mainId] : []), ...others.map((row) => row.id)]
    const ranges = coalesce([
      ...(resync ? everything(window) : changeRanges),
      ...others.flatMap((row) => row.ranges),
    ])
    await tx
      .update(channelPushes)
      .set({ status: 'sending', startedAt: now, updatedAt: now })
      .where(inArray(channelPushes.id, pushIds))
    await tx
      .update(channelConnections)
      .set({ pushingSince: now, updatedAt: now })
      .where(eq(channelConnections.id, connection.id))
    return {
      connection,
      pushIds,
      mainId,
      ranges,
      window,
      today: calendarDateIn(hotel.timeZone, now),
    }
  })
}

async function recordSuccess(deps: ChannelDeps, work: Claim, values: number, now: Date) {
  const { connection } = work
  await deps.db.transaction(async (tx) => {
    await tx
      .select({ id: channelConnections.id })
      .from(channelConnections)
      .where(eq(channelConnections.id, connection.id))
      .for('update')
    await tx
      .update(channelPushes)
      .set({
        status: 'sent',
        attempts: sql`${channelPushes.attempts} + 1`,
        // A retry that went through keeps the last failure's message: the log reads "Sent on
        // attempt 2" with what went wrong first.
        nextAttemptAt: null,
        finishedAt: now,
        valuesSent: values,
        updatedAt: now,
      })
      .where(inArray(channelPushes.id, work.pushIds))
    // Earlier failures whose every night this push sent again: covered.
    const failing = await tx
      .select({ id: channelPushes.id, ranges: channelPushes.ranges, status: channelPushes.status })
      .from(channelPushes)
      .where(
        and(
          eq(channelPushes.propertyId, connection.propertyId),
          inArray(channelPushes.status, ['retrying', 'failed']),
        ),
      )
      .for('update')
    const covered = failing.filter((row) => covers(work.ranges, row.ranges, work.window))
    if (covered.length > 0) {
      await tx
        .update(channelPushes)
        .set({
          status: 'covered',
          coveredById: work.mainId ?? work.pushIds[0] ?? null,
          nextAttemptAt: null,
          finishedAt: now,
          updatedAt: now,
        })
        .where(
          inArray(
            channelPushes.id,
            covered.map((row) => row.id),
          ),
        )
    }
    const stillFailing = failing.some((row) => row.status === 'retrying' && !covered.includes(row))
    await tx
      .update(channelConnections)
      .set({
        lastSuccessAt: now,
        pushingSince: null,
        // Another push still failing keeps the alert's count going; otherwise all clear.
        ...(stillFailing ? {} : { failedAttempts: 0, alertedAt: null }),
        updatedAt: now,
      })
      .where(eq(channelConnections.id, connection.id))
  })
}

async function recordFailure(deps: ChannelDeps, work: Claim, message: string, now: Date) {
  const { connection } = work
  await deps.db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(channelConnections)
      .where(eq(channelConnections.id, connection.id))
      .for('update')
    const rows = await tx
      .select()
      .from(channelPushes)
      .where(inArray(channelPushes.id, work.pushIds))
    let firstFailed = now
    for (const row of rows) {
      const attempts = row.attempts + 1
      const first = row.firstFailedAt ?? now
      if (first < firstFailed) firstFailed = first
      const next = nextRetryAt(attempts, first, now)
      await tx
        .update(channelPushes)
        .set({
          status: next ? 'retrying' : 'failed',
          attempts,
          message,
          firstFailedAt: first,
          nextAttemptAt: next,
          finishedAt: next ? null : now,
          updatedAt: now,
        })
        .where(eq(channelPushes.id, row.id))
    }
    const failedAttempts = (locked?.failedAttempts ?? 0) + 1
    const alert = failedAttempts >= CHANNEL_ALERT_AFTER && !locked?.alertedAt
    await tx
      .update(channelConnections)
      .set({
        failedAttempts,
        pushingSince: null,
        ...(alert ? { alertedAt: now } : {}),
        updatedAt: now,
      })
      .where(eq(channelConnections.id, connection.id))
    if (alert) {
      await notify(tx, {
        organizationId: connection.organizationId,
        propertyId: connection.propertyId,
        eventKey: `channels_failing:${connection.id}:${firstFailed.toISOString()}`,
        subject: { kind: 'channels_failing', failedAt: firstFailed.toISOString(), message },
      })
    }
  })
}

// One run of `channels.push` for a hotel.
export async function pushHotel(
  deps: ChannelDeps,
  propertyId: string,
  now: Date = new Date(),
): Promise<PushOutcome> {
  const work = await claim(deps, propertyId, now)
  if (typeof work === 'string') return work
  const { connection } = work
  const scope = { organizationId: connection.organizationId, propertyId }
  try {
    const values = await readAri(deps.db, scope, work.ranges, work.window)
    let sent = 0
    if (values.availability.length + values.rates.length > 0) {
      const provider = providerOf(deps.channels, connection.provider)
      const apiKey = connection.apiKeySealed ? openSecret(connection.apiKeySealed) : ''
      const result = await provider.pushAri(
        { providerPropertyId: connection.providerPropertyId, apiKey },
        { ...values, today: work.today },
      )
      sent = result.values
    }
    await recordSuccess(deps, work, sent, new Date(Math.max(now.getTime(), Date.now())))
    return 'sent'
  } catch (error) {
    await recordFailure(deps, work, messageOf(error), now)
    return 'failed'
  }
}

// Whether the hotel has changes no push has taken yet (the job queues itself again).
export async function hasPending(deps: Pick<ChannelDeps, 'db'>, propertyId: string) {
  const [row] = await deps.db
    .select({ id: ariChanges.id })
    .from(ariChanges)
    .where(and(eq(ariChanges.propertyId, propertyId), isNull(ariChanges.pushId)))
    .limit(1)
  return Boolean(row)
}

// The minute tick: hotels with changes waiting (a NOTIFY missed while the worker was down), a full
// resync asked for, or a failed push due again.
export async function hotelsToPush(deps: Pick<ChannelDeps, 'db'>, now: Date = new Date()) {
  const rows = await deps.db.execute<{ property_id: string }>(sql`
    select distinct property_id from ${ariChanges} where push_id is null
    union
    select distinct property_id from ${channelPushes}
    where status = 'queued' or (status = 'retrying' and next_attempt_at <= ${now.toISOString()}::timestamptz)
      or (status = 'sending' and started_at < ${new Date(now.getTime() - STALE_CLAIM_MS).toISOString()}::timestamptz)`)
  return rows.rows.map((row) => row.property_id)
}

// The sync log keeps CHANNEL_LOG_DAYS days (their changes go with them).
export async function purgeOldPushes(deps: Pick<ChannelDeps, 'db'>, now: Date = new Date()) {
  const before = new Date(now.getTime() - CHANNEL_LOG_DAYS * 86_400_000)
  const removed = await deps.db
    .delete(channelPushes)
    .where(
      and(
        lt(channelPushes.createdAt, before),
        ne(channelPushes.status, 'retrying'),
        ne(channelPushes.status, 'sending'),
        ne(channelPushes.status, 'queued'),
      ),
    )
    .returning({ id: channelPushes.id })
  return removed.length
}
