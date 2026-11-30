// nightAudit.start and nightAudit.resume (spec: "Run", "Interrupted and resume"). Start takes the
// hotel row FOR UPDATE briefly: the blocking checks are re-run under it, and the run (unique per
// hotel and business date, so two people pressing Run get one) is inserted with its audit event.
// The job is queued after the commit. Resume re-queues the same run, never a new one.
import {
  clockAt,
  type NightAuditRun,
  resumeNightAuditSchema,
  type StartNightAuditInput,
  startNightAuditSchema,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { nightAuditRuns } from '../db/schema/night-audit.ts'
import { devices } from '../db/schema/tenancy.ts'
import type { Tx } from '../folios/context.ts'
import { readBookingHotel } from '../reservations/context.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import { blockingProblems, gatherChecks } from './checks.ts'
import { type AuditClock, lockHotel, openingOf, type RunRow, requireAuditRun } from './context.ts'
import {
  alreadyClosed,
  alreadyRunning,
  blocked,
  idempotencyConflict,
  notInterrupted,
  notOpen,
  runChanged,
  runNotFound,
  stopped,
  wrongDate,
} from './errors.ts'
import { type AuditDeps, isStale, kickRun } from './job.ts'
import { previewOf } from './pending.ts'

export const runView = (run: RunRow, now = new Date()): NightAuditRun => ({
  id: run.id,
  businessDate: run.businessDate,
  status: isStale(run, now) ? 'interrupted' : run.status,
  step: run.step,
  staysTotal: run.staysTotal,
  staysDone: Math.min(run.staysDone, run.staysTotal),
  nightsPosted: run.nightsPosted,
  grossPosted: run.grossPosted,
  startedAt: run.startedAt.toISOString(),
  startedByName: run.startedByName,
  deviceName: run.deviceName,
  errorCode: run.errorCode,
  completedAt: run.completedAt?.toISOString() ?? null,
  dayCloseId: run.dayCloseId,
  version: run.version,
})

async function existingFor(tx: Tx, propertyId: string, date: string) {
  const [run] = await tx
    .select()
    .from(nightAuditRuns)
    .where(and(eq(nightAuditRuns.propertyId, propertyId), eq(nightAuditRuns.businessDate, date)))
  return run
}

async function startInTx(
  tx: Tx,
  access: Access,
  input: z.output<typeof startNightAuditSchema>,
  clock: AuditClock,
): Promise<{ run: RunRow; created: boolean }> {
  // The hotel first: its scope check (a member limited to other hotels learns nothing), then its
  // lock, under which a resend of the same key finds the run its twin made (a replay, not a clash).
  const locked = await lockHotel(tx, access, input.propertyId)
  const [byKey] = await tx
    .select()
    .from(nightAuditRuns)
    .where(
      and(
        eq(nightAuditRuns.organizationId, access.organizationId),
        eq(nightAuditRuns.idempotencyKey, input.idempotencyKey),
      ),
    )
  if (byKey) {
    if (byKey.propertyId !== locked.id || byKey.businessDate !== input.businessDate) {
      throw idempotencyConflict()
    }
    return { run: byKey, created: false }
  }
  const existing = await existingFor(tx, locked.id, input.businessDate)
  if (existing?.status === 'completed' && existing.completedAt) {
    throw alreadyClosed(
      existing.businessDate,
      clockAt(existing.completedAt, locked.timeZone),
      existing.startedByName,
    )
  }
  if (existing?.status === 'interrupted' || (existing && isStale(existing))) throw stopped()
  if (existing)
    throw alreadyRunning(existing.businessDate, existing.startedByName, existing.deviceName)
  if (locked.businessDate !== input.businessDate) throw wrongDate(locked.businessDate)
  const hotel = await readBookingHotel(tx, access, locked.id)
  if (!openingOf(hotel, clock).open) throw notOpen(hotel.businessDate)
  const firstAudit = hotel.liveSince === null
  const data = await gatherChecks(tx, access, hotel, { firstAudit, now: clock.now })
  const problems = blockingProblems(data)
  if (problems.length) throw blocked(problems)
  const preview = await previewOf(tx, access, hotel)
  const device = access.deviceId
    ? (
        await tx.select({ name: devices.name }).from(devices).where(eq(devices.id, access.deviceId))
      )[0]
    : undefined
  const now = clock.now ?? new Date()
  const [run] = await tx
    .insert(nightAuditRuns)
    .values({
      organizationId: access.organizationId,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      startedByMemberId: access.memberId,
      startedByUserId: access.userId,
      startedByName: access.userName,
      deviceId: access.deviceId,
      deviceName: device?.name ?? null,
      startedAt: now,
      staysTotal: preview.stays,
      idempotencyKey: input.idempotencyKey,
    })
    .returning()
  if (!run) throw new Error('run not written')
  const own = data.shifts.find((s) => s.memberId === access.memberId)
  await recordAudit(tx, access, {
    action: 'night_audit.started',
    entityType: 'night_audit_run',
    entityId: run.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      runId: run.id,
      businessDate: hotel.businessDate,
      checks: data.checks.map((c) => ({ kind: c.kind, tone: c.tone, title: c.title })),
      preview: { stays: preview.stays, nights: preview.nights, gross: preview.gross },
      ownShiftKeptOpen: own ? { shiftId: own.shiftId, drawerName: own.drawerName } : null,
      firstAudit,
    },
  })
  return { run, created: true }
}

export async function startNightAudit(
  deps: AuditDeps,
  access: Access,
  raw: StartNightAuditInput,
  clock: AuditClock = {},
): Promise<NightAuditRun> {
  requireAuditRun(access)
  const input = startNightAuditSchema.parse(raw)
  const anyTime = clock.anyTime ?? deps.anyTime ?? false
  let started: { run: RunRow; created: boolean }
  try {
    started = await deps.db.transaction((tx) => startInTx(tx, access, input, { ...clock, anyTime }))
  } catch (error) {
    // Two people pressing Run at once: the second sees the first's run.
    if (isUniqueViolation(error) && violatedConstraint(error) === 'night_audit_runs_one_per_date') {
      const [other] = await deps.db
        .select()
        .from(nightAuditRuns)
        .where(
          and(
            eq(nightAuditRuns.organizationId, access.organizationId),
            eq(nightAuditRuns.propertyId, input.propertyId),
            eq(nightAuditRuns.businessDate, input.businessDate),
          ),
        )
      if (other) throw alreadyRunning(other.businessDate, other.startedByName, other.deviceName)
    }
    throw error
  }
  const { run } = started
  // A replay answers with the run as it stands; only a new run's job is queued here (a run whose
  // job was lost shows as stopped after 10 minutes and is resumed).
  if (started.created) await kickRun(deps, run.id)
  const [fresh] = await deps.db.select().from(nightAuditRuns).where(eq(nightAuditRuns.id, run.id))
  return runView(fresh ?? run)
}

export async function resumeNightAudit(
  deps: AuditDeps,
  access: Access,
  raw: z.input<typeof resumeNightAuditSchema>,
): Promise<NightAuditRun> {
  requireAuditRun(access)
  const input = resumeNightAuditSchema.parse(raw)
  const run = await deps.db.transaction(async (tx) => {
    const [found] = await tx
      .select()
      .from(nightAuditRuns)
      .where(
        and(
          eq(nightAuditRuns.id, input.runId),
          eq(nightAuditRuns.organizationId, access.organizationId),
          scopeToProperties(access, nightAuditRuns.propertyId),
        ),
      )
    if (!found) throw runNotFound()
    await lockHotel(tx, access, found.propertyId)
    const [row] = await tx
      .select()
      .from(nightAuditRuns)
      .where(eq(nightAuditRuns.id, found.id))
      .for('update')
    if (!row) throw runNotFound()
    // A resend of the same Resume: already resumed.
    if (row.version === input.version + 1 && row.status === 'posting') return row
    if (row.status !== 'interrupted' && !isStale(row)) throw notInterrupted()
    if (row.version !== input.version) throw runChanged()
    const [updated] = await tx
      .update(nightAuditRuns)
      .set({ status: 'posting', errorCode: null, version: row.version + 1, updatedAt: new Date() })
      .where(eq(nightAuditRuns.id, row.id))
      .returning()
    await recordAudit(tx, access, {
      action: 'night_audit.resumed',
      entityType: 'night_audit_run',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: row.businessDate,
      after: { step: row.step, staysDone: row.staysDone, staysTotal: row.staysTotal },
    })
    return updated ?? row
  })
  await kickRun(deps, run.id)
  const [fresh] = await deps.db.select().from(nightAuditRuns).where(eq(nightAuditRuns.id, run.id))
  return runView(fresh ?? run)
}
