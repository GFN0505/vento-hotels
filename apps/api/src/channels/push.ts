// The push (spec: "Main path", "Behind the scenes"): `channels.push` for one hotel, at most once per
// CHANNEL_DEBOUNCE_SECONDS (pg-boss debounce keyed by the hotel). It claims every pending change, a
// requested full resync and any failed push due again, coalesces their nights per room type and
// kind, reads the current values after commit (ari.ts) and sends one batch through the provider.
// The outcome is written to the sync log: Sent (and earlier failures it covered marked "Covered by a
// later push"), or Retrying at 1, 5, 15 and 60 minutes then hourly for 24 hours (then Failed). After
// CHANNEL_ALERT_AFTER failed attempts in a row the GM and revenue managers are told, once, until a
// push succeeds. No provider call happens inside a transaction.
// Availability never waits: rate and restriction changes are held a little to go together
// (ratesWaitSeconds), and while a failed push waits for its retry only availability goes ahead, so
// a refused price can't leave a sold room on sale.
import {
  addDays,
  CHANNEL_ALERT_AFTER,
  CHANNEL_LOG_DAYS,
  CHANNEL_WINDOW_DAYS,
  calendarDateIn,
  nextRetryAt,
  ratesWaitSeconds,
} from '@vento/shared'
import { and, asc, eq, gt, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm'
import {
  ariChanges,
  channelConnections,
  channelMappings,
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

export const PUSH_WENT_WRONG = 'Something went wrong sending to channels.'

// The provider's own words for the log; anything else is our fault and its detail goes to error
// tracking only (never into the log, the notification or the status line).
function messageOf(error: unknown): string {
  if (error instanceof ChannelProviderRejected || error instanceof ChannelProviderUnavailable) {
    return error.message
  }
  reportError(error, 'channels.push')
  return PUSH_WENT_WRONG
}

// Switched off, or Demo channels where they aren't allowed: nothing will send what is waiting, so
// it goes (changes dropped, open pushes stopped) and the tick stops asking.
async function stopWaiting(tx: Tx, scope: Scope, message: string, now: Date) {
  await tx
    .delete(ariChanges)
    .where(
      and(
        eq(ariChanges.organizationId, scope.organizationId),
        eq(ariChanges.propertyId, scope.propertyId),
        isNull(ariChanges.pushId),
      ),
    )
  await tx
    .update(channelPushes)
    .set({ status: 'failed', message, nextAttemptAt: null, finishedAt: now, updatedAt: now })
    .where(
      and(
        eq(channelPushes.organizationId, scope.organizationId),
        eq(channelPushes.propertyId, scope.propertyId),
        inArray(channelPushes.status, ['queued', 'retrying', 'sending']),
      ),
    )
}

type Tx = Parameters<Parameters<ChannelDeps['db']['transaction']>[0]>[0]
type Scope = { organizationId: string; propertyId: string }

type Claim = {
  connection: typeof channelConnections.$inferSelect
  // pushingSince as claimed: the heartbeat moves it only while it is still ours.
  claimedAt: Date
  pushIds: string[]
  mainId: string | null
  ranges: PushRange[]
  window: { from: string; to: string }
  today: string
  // Sent ahead of a waiting retry: when that retry goes. A failure here joins it and doesn't count
  // towards the alert.
  aheadOf: Date | null
}

// Seconds until the rate and restriction changes among these may go (0: now, or there are none).
function ratesDueIn(changes: readonly { kind: string; createdAt: Date }[], now: Date): number {
  const times = changes
    .filter((row) => row.kind !== 'availability')
    .map((row) => row.createdAt.getTime())
  if (times.length === 0) return 0
  const first = times.reduce((a, b) => Math.min(a, b))
  const last = times.reduce((a, b) => Math.max(a, b))
  return ratesWaitSeconds(new Date(first), new Date(last), now)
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
        .where(
          and(
            eq(ariChanges.organizationId, scope.organizationId),
            eq(ariChanges.propertyId, propertyId),
            isNull(ariChanges.pushId),
          ),
        )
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
    if (!features.includes('booking_engine')) {
      await stopWaiting(tx, scope, 'Stopped: channels are switched off for this group.', now)
      return 'off'
    }
    if (connection.provider === 'demo' && !deps.channels.demoAllowed) {
      await stopWaiting(tx, scope, 'Stopped: Demo channels only work on demo servers.', now)
      return 'off'
    }
    const [hotel] = await tx
      .select({ businessDate: properties.businessDate, timeZone: properties.timeZone })
      .from(properties)
      .where(eq(properties.id, propertyId))
    if (!hotel) return 'idle'
    const window = windowFrom(hotel.businessDate)

    // In retry backoff (a push failing, its next attempt still ahead), new rates and restrictions
    // wait for that attempt; the due retry carries them. Availability goes ahead of it.
    const backingOff = await tx
      .select({ ranges: channelPushes.ranges, nextAttemptAt: channelPushes.nextAttemptAt })
      .from(channelPushes)
      .where(
        and(
          eq(channelPushes.organizationId, scope.organizationId),
          eq(channelPushes.propertyId, propertyId),
          eq(channelPushes.status, 'retrying'),
          gt(channelPushes.nextAttemptAt, now),
        ),
      )
      .orderBy(asc(channelPushes.nextAttemptAt))
    const inBackoff = connection.failedAttempts > 0 && backingOff.length > 0
    const open = await tx
      .select()
      .from(channelPushes)
      .where(
        and(
          eq(channelPushes.organizationId, scope.organizationId),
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
    const ahead = inBackoff && open.length === 0
    const waiting = await tx
      .select()
      .from(ariChanges)
      .where(
        and(
          eq(ariChanges.organizationId, scope.organizationId),
          eq(ariChanges.propertyId, propertyId),
          isNull(ariChanges.pushId),
        ),
      )
      .orderBy(asc(ariChanges.createdAt))
      .for('update', { skipLocked: true })
    // Mapping rows waiting to be closed at the provider count as work too.
    const [closing] = await tx
      .select({ id: channelMappings.id })
      .from(channelMappings)
      .where(
        and(
          eq(channelMappings.organizationId, scope.organizationId),
          eq(channelMappings.propertyId, propertyId),
          eq(channelMappings.closePending, true),
        ),
      )
      .limit(1)
    // Anything else going to the provider now takes the waiting rates along.
    const holdRates = ahead || (open.length === 0 && !closing && ratesDueIn(waiting, now) > 0)
    const pending = holdRates ? waiting.filter((row) => row.kind === 'availability') : waiting
    if (pending.length === 0 && open.length === 0 && (ahead || !closing)) return 'idle'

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
    if (!resync && (pending.length > 0 || (closing && others.length === 0))) {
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
      // Rooms sold in a push that failed go with this one, not only at their own retry.
      ...(ahead
        ? backingOff.flatMap((row) => row.ranges.filter((range) => range.kind === 'availability'))
        : []),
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
      claimedAt: now,
      pushIds,
      mainId,
      ranges,
      window,
      today: calendarDateIn(hotel.timeZone, now),
      aheadOf: ahead ? (backingOff[0]?.nextAttemptAt ?? null) : null,
    }
  })
}

async function recordSuccess(
  deps: ChannelDeps,
  work: Claim,
  sent: { values: number; taskIds: string[]; closedMappingIds: string[] },
  now: Date,
) {
  const { connection } = work
  const values = sent.values
  await deps.db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: channelConnections.id, connected: channelConnections.connected })
      .from(channelConnections)
      .where(eq(channelConnections.id, connection.id))
      .for('update')
    // Disconnected meanwhile: Disconnect already stopped these pushes; leave them as it wrote them.
    if (!locked?.connected) {
      await tx
        .update(channelConnections)
        .set({ pushingSince: null, updatedAt: now })
        .where(eq(channelConnections.id, connection.id))
      return
    }
    if (sent.closedMappingIds.length > 0) {
      await tx
        .update(channelMappings)
        .set({ closePending: false, updatedAt: now })
        .where(inArray(channelMappings.id, sent.closedMappingIds))
    }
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
        providerTaskIds: sent.taskIds,
        updatedAt: now,
      })
      .where(inArray(channelPushes.id, work.pushIds))
    // Earlier failures whose every night this push sent again: covered.
    const failing = await tx
      .select({ id: channelPushes.id, ranges: channelPushes.ranges, status: channelPushes.status })
      .from(channelPushes)
      .where(
        and(
          eq(channelPushes.organizationId, connection.organizationId),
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
        // Nothing sent (nothing mapped for those nights): not a sign channels are up to date.
        ...(values > 0 ? { lastSuccessAt: now } : {}),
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
    if (!locked?.connected) {
      await tx
        .update(channelConnections)
        .set({ pushingSince: null, updatedAt: now })
        .where(eq(channelConnections.id, connection.id))
      return
    }
    const rows = await tx
      .select()
      .from(channelPushes)
      .where(inArray(channelPushes.id, work.pushIds))
    let firstFailed = now
    // Pushes that failed together retry together, on the longest-failing one's schedule.
    const tries = rows.reduce((most, row) => Math.max(most, row.attempts + 1), 1)
    for (const row of rows) {
      const attempts = row.attempts + 1
      const first = row.firstFailedAt ?? now
      if (first < firstFailed) firstFailed = first
      const next = work.aheadOf ?? nextRetryAt(tries, first, now)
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
    const failedAttempts = locked.failedAttempts + (work.aheadOf ? 0 : 1)
    const alert = failedAttempts >= CHANNEL_ALERT_AFTER && !locked.alertedAt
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
    // Capacity, bookings and prices from one snapshot.
    const values = await deps.db.transaction((tx) => readAri(tx, scope, work.ranges, work.window), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    })
    let sent = 0
    let taskIds: string[] = []
    if (values.availability.length + values.rates.length > 0) {
      const provider = providerOf(deps.channels, connection.provider)
      const apiKey = connection.apiKeySealed ? openSecret(connection.apiKeySealed) : ''
      const result = await provider.pushAri(
        { providerPropertyId: connection.providerPropertyId, apiKey },
        { availability: values.availability, rates: values.rates, today: work.today },
        () => heartbeat(deps, work),
      )
      sent = result.values
      taskIds = result.taskIds
    }
    await recordSuccess(
      deps,
      work,
      { values: sent, taskIds, closedMappingIds: values.closedMappingIds },
      new Date(Math.max(now.getTime(), Date.now())),
    )
    return 'sent'
  } catch (error) {
    await recordFailure(deps, work, messageOf(error), now)
    return 'failed'
  }
}

// A long push (a full resync waiting on Channex's per-minute limit) keeps its claim, so no other
// worker takes the hotel over as stale and sends the same values twice.
async function heartbeat(deps: ChannelDeps, work: Claim) {
  const at = new Date(Math.max(Date.now(), work.claimedAt.getTime()))
  await deps.db
    .update(channelConnections)
    .set({ pushingSince: at })
    .where(
      and(
        eq(channelConnections.id, work.connection.id),
        eq(channelConnections.pushingSince, work.claimedAt),
      ),
    )
  // Later heartbeats match the new time.
  work.claimedAt = at
}

// The changes no push has taken yet: whether any is availability, and the seconds until the rates
// and restrictions among them may go (null: none waiting). The job queues itself again from this.
export async function waitingChanges(
  deps: Pick<ChannelDeps, 'db'>,
  propertyId: string,
  now: Date,
): Promise<{ availability: boolean; ratesIn: number | null }> {
  const rows = await deps.db
    .select({ kind: ariChanges.kind, createdAt: ariChanges.createdAt })
    .from(ariChanges)
    .innerJoin(
      channelConnections,
      and(
        eq(channelConnections.propertyId, ariChanges.propertyId),
        eq(channelConnections.organizationId, ariChanges.organizationId),
      ),
    )
    .where(and(eq(ariChanges.propertyId, propertyId), isNull(ariChanges.pushId)))
  return {
    availability: rows.some((row) => row.kind === 'availability'),
    ratesIn: rows.some((row) => row.kind !== 'availability') ? ratesDueIn(rows, now) : null,
  }
}

// The minute tick: hotels with changes waiting (a NOTIFY missed while the worker was down), a full
// resync asked for, or a failed push due again.
// Hotels in retry backoff are left to their due retry, unless availability is waiting;
// organization and hotel go together.
export async function hotelsToPush(deps: Pick<ChannelDeps, 'db'>, now: Date = new Date()) {
  const at = now.toISOString()
  const stale = new Date(now.getTime() - STALE_CLAIM_MS).toISOString()
  const rows = await deps.db.execute<{ organization_id: string; property_id: string }>(sql`
    select c.organization_id, c.property_id from ${channelConnections} c
    where c.connected and (
      exists (
        select 1 from ${ariChanges} a
        where a.organization_id = c.organization_id and a.property_id = c.property_id
          and a.push_id is null
          and (a.kind = 'availability' or not (c.failed_attempts > 0 and exists (
            select 1 from ${channelPushes} r
            where r.organization_id = c.organization_id and r.property_id = c.property_id
              and r.status = 'retrying' and r.next_attempt_at > ${at}::timestamptz))))
      or exists (
        select 1 from ${channelMappings} m
        where m.organization_id = c.organization_id and m.property_id = c.property_id
          and m.close_pending)
      or exists (
        select 1 from ${channelPushes} p
        where p.organization_id = c.organization_id and p.property_id = c.property_id
          and (p.status = 'queued'
            or (p.status = 'retrying' and p.next_attempt_at <= ${at}::timestamptz)
            or (p.status = 'sending' and p.started_at < ${stale}::timestamptz))))`)
  return rows.rows.map((row) => row.property_id)
}

// The sync log keeps CHANNEL_LOG_DAYS days (their changes go with them).
export async function purgeOldPushes(deps: Pick<ChannelDeps, 'db'>, now: Date = new Date()) {
  const before = new Date(now.getTime() - CHANNEL_LOG_DAYS * 86_400_000)
  // Group by group, like every other query on these tables.
  const groups = await deps.db
    .selectDistinct({ organizationId: channelConnections.organizationId })
    .from(channelConnections)
  let total = 0
  for (const { organizationId } of groups) {
    total += await purgeGroup(deps, organizationId, before)
  }
  return total
}

async function purgeGroup(deps: Pick<ChannelDeps, 'db'>, organizationId: string, before: Date) {
  const removed = await deps.db
    .delete(channelPushes)
    .where(
      and(
        eq(channelPushes.organizationId, organizationId),
        lt(channelPushes.createdAt, before),
        ne(channelPushes.status, 'retrying'),
        ne(channelPushes.status, 'sending'),
        ne(channelPushes.status, 'queued'),
      ),
    )
    .returning({ id: channelPushes.id })
  return removed.length
}
