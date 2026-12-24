// Preparing a run and changing its draft (spec: "User flow" 1–2): Prepare (one per company and
// month, idempotent on the form's key; a race for the same month makes one run and the other hears
// RUN_EXISTS with its id), Recalculate, one-off lines and Discard draft. Each runs in one transaction
// with the run row locked first and its version checked, and writes an audit event with totals only.
import {
  type AddPayrollLineInput,
  addPayrollLineSchema,
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  discardPayrollRunSchema,
  monthLabel,
  type PayrollRunDetail,
  type PreparePayrollRunInput,
  preparePayrollRunSchema,
  recalculatePayrollRunSchema,
  removePayrollLineSchema,
  type SetPayrollDaysInput,
  setPayrollDaysSchema,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { payrollRunAdjustments, payrollRunDays, payrollRuns } from '../db/schema/payroll.ts'
import { ensurePayrollSetup } from '../employees/setup.ts'
import { lockedThrough } from '../ledger/periods.ts'
import type { Access } from '../tenancy/access.ts'
import { requireAttendanceCovered } from './attendance-check.ts'
import { daysIn } from './calc.ts'
import {
  companyFor,
  type Db,
  lockRun,
  monthBounds,
  type RunRow,
  requirePrepare,
  type Tx,
} from './context.ts'
import {
  daysFromAttendance,
  daysNotNeeded,
  daysTooMany,
  employeeNotOnRun,
  lineNotFound,
  monthAhead,
  monthLocked,
  runExists,
  runLocked,
} from './errors.ts'
import { usesAttendance } from './service-charge.ts'
import { runView } from './view.ts'
import { employeeIdsOn, inMonth, workLines } from './work.ts'

export const totalsOf = (run: RunRow) => ({
  headcount: run.headcount,
  gross: run.gross,
  additions: run.additions,
  paye: run.paye,
  pension: run.pension,
  nhf: run.nhf,
  otherDeductions: run.otherDeductions,
  net: run.net,
  pensionEmployer: run.pensionEmployer,
  nsitf: run.nsitf,
  itf: run.itf,
  serviceChargeShare: run.serviceChargeShare,
})

export const currentMonth = () => calendarDateIn(DEFAULT_TIME_ZONE).slice(0, 7)

async function reread(tx: Pick<Tx, 'select'>, runId: string): Promise<RunRow> {
  const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, runId))
  if (!run) throw new Error('The run was just written')
  return run
}

// A replay is the same company and month with the same key; another run's key is no replay.
async function existing(
  db: Pick<Db, 'select'>,
  access: Access,
  input: { entityId: string; month: string; idempotencyKey: string },
) {
  const [run] = await db
    .select({ id: payrollRuns.id })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.organizationId, access.organizationId),
        eq(payrollRuns.entityId, input.entityId),
        eq(payrollRuns.month, input.month),
        eq(payrollRuns.idempotencyKey, input.idempotencyKey),
      ),
    )
  return run?.id ?? null
}

export async function prepareRun(
  db: Db,
  access: Access,
  raw: PreparePayrollRunInput,
): Promise<PayrollRunDetail> {
  requirePrepare(access)
  const input = preparePayrollRunSchema.parse(raw)
  const company = await companyFor(db, access, input.entityId)
  // A group from before brick 15 gets the service charge rule (To verify) the first time.
  await ensurePayrollSetup(db, access.organizationId)
  const replayed = await existing(db, access, input)
  if (replayed) return runView(db, access, replayed)
  if (input.month > currentMonth()) throw monthAhead(input.month)
  const through = await lockedThrough(db, company.id)
  if (through && input.month <= through) throw monthLocked(input.month)
  let id: string
  try {
    id = await db.transaction(async (tx) => {
      const [made] = await tx
        .insert(payrollRuns)
        .values({
          organizationId: access.organizationId,
          entityId: company.id,
          month: input.month,
          periodEnd: monthBounds(input.month).last,
          preparedByMemberId: access.memberId,
          preparedByName: access.userName,
          changedByMemberId: access.memberId,
          changedByName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      if (!made) throw new Error('Insert returned nothing')
      // D34: refused (and rolled back) when attendance looks incomplete and no reason is given.
      const short = await requireAttendanceCovered(
        tx,
        made,
        await inMonth(tx, made),
        usesAttendance(access),
        input.attendanceReason,
        { memberId: access.memberId, name: access.userName },
      )
      await workLines(tx, made, usesAttendance(access))
      await tx
        .update(payrollRuns)
        .set(short.ack)
        .where(
          and(eq(payrollRuns.id, made.id), eq(payrollRuns.organizationId, access.organizationId)),
        )
      const run = await reread(tx, made.id)
      await recordAudit(tx, access, {
        action: 'payroll_run.prepared',
        entityType: 'payroll_run',
        entityId: run.id,
        reason: short.audit ? (input.attendanceReason ?? null) : null,
        after: { companyName: company.name, month: run.month, ...totalsOf(run), ...short.audit },
      })
      return run.id
    })
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    const again = await existing(db, access, input)
    if (again) return runView(db, access, again)
    const [taken] = await db
      .select({ id: payrollRuns.id })
      .from(payrollRuns)
      .where(
        and(
          eq(payrollRuns.organizationId, access.organizationId),
          eq(payrollRuns.entityId, company.id),
          eq(payrollRuns.month, input.month),
        ),
      )
    throw runExists(input.month, taken?.id ?? null)
  }
  return runView(db, access, id)
}

// A draft, locked at this version, for a change.
async function lockDraft(tx: Tx, access: Access, runId: string, version: number) {
  const locked = await lockRun(tx, access, runId, version)
  if (locked.run.status !== 'draft') throw runLocked(locked.run.status)
  return locked
}

async function changed(tx: Tx, access: Access, run: RunRow) {
  await tx
    .update(payrollRuns)
    .set({
      changedByMemberId: access.memberId,
      changedByName: access.userName,
      version: run.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(payrollRuns.id, run.id))
  return reread(tx, run.id)
}

export async function recalculateRun(
  db: Db,
  access: Access,
  raw: z.input<typeof recalculatePayrollRunSchema>,
): Promise<PayrollRunDetail> {
  requirePrepare(access)
  const input = recalculatePayrollRunSchema.parse(raw)
  await ensurePayrollSetup(db, access.organizationId)
  await db.transaction(async (tx) => {
    const { run, company } = await lockDraft(tx, access, input.runId, input.version)
    const short = await requireAttendanceCovered(
      tx,
      run,
      await inMonth(tx, run),
      usesAttendance(access),
      input.attendanceReason,
      { memberId: access.memberId, name: access.userName },
    )
    await workLines(tx, run, usesAttendance(access))
    await tx
      .update(payrollRuns)
      .set(short.ack)
      .where(and(eq(payrollRuns.id, run.id), eq(payrollRuns.organizationId, access.organizationId)))
    const after = await changed(tx, access, run)
    await recordAudit(tx, access, {
      action: 'payroll_run.recalculated',
      entityType: 'payroll_run',
      entityId: run.id,
      reason: short.audit ? (input.attendanceReason ?? null) : null,
      before: totalsOf(run),
      after: {
        companyName: company.name,
        month: run.month,
        ...totalsOf(after),
        ...short.audit,
        ...(short.audit ? {} : { attendanceAcknowledged: short.ack.attendanceAckReason !== null }),
      },
    })
  })
  return runView(db, access, input.runId)
}

export async function addLine(
  db: Db,
  access: Access,
  raw: AddPayrollLineInput,
): Promise<PayrollRunDetail> {
  requirePrepare(access)
  const input = addPayrollLineSchema.parse(raw)
  const [seen] = await db
    .select({ runId: payrollRunAdjustments.runId })
    .from(payrollRunAdjustments)
    .where(
      and(
        eq(payrollRunAdjustments.organizationId, access.organizationId),
        eq(payrollRunAdjustments.idempotencyKey, input.idempotencyKey),
      ),
    )
  if (seen) return runView(db, access, seen.runId)
  try {
    await db.transaction(async (tx) => {
      const { run } = await lockDraft(tx, access, input.runId, input.version)
      if (!(await employeeIdsOn(tx, run.id)).includes(input.employeeId)) throw employeeNotOnRun()
      const taxable = input.kind === 'addition' && input.taxable
      const [made] = await tx
        .insert(payrollRunAdjustments)
        .values({
          organizationId: access.organizationId,
          runId: run.id,
          employeeId: input.employeeId,
          kind: input.kind,
          label: input.label,
          amount: input.amount,
          taxable,
          reason: input.reason,
          addedByMemberId: access.memberId,
          addedByName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning({ id: payrollRunAdjustments.id })
      await workLines(tx, run, usesAttendance(access), input.employeeId)
      const after = await changed(tx, access, run)
      // The one-off line's own amount and reason, never the person's pay.
      await recordAudit(tx, access, {
        action: 'payroll_run.line_added',
        entityType: 'payroll_run',
        entityId: run.id,
        reason: input.reason,
        after: {
          adjustmentId: made?.id ?? null,
          kind: input.kind,
          label: input.label,
          amount: input.amount,
          taxable,
          net: after.net,
        },
      })
    })
  } catch (error) {
    // A double tap: the first add moved the run on (RUN_CHANGED) or took the key (unique).
    const [again] = await db
      .select({ runId: payrollRunAdjustments.runId })
      .from(payrollRunAdjustments)
      .where(
        and(
          eq(payrollRunAdjustments.organizationId, access.organizationId),
          eq(payrollRunAdjustments.idempotencyKey, input.idempotencyKey),
        ),
      )
    if (again) return runView(db, access, again.runId)
    throw error
  }
  return runView(db, access, input.runId)
}

export async function removeLine(
  db: Db,
  access: Access,
  raw: z.input<typeof removePayrollLineSchema>,
): Promise<PayrollRunDetail> {
  requirePrepare(access)
  const input = removePayrollLineSchema.parse(raw)
  await db.transaction(async (tx) => {
    const { run } = await lockDraft(tx, access, input.runId, input.version)
    const [gone] = await tx
      .delete(payrollRunAdjustments)
      .where(
        and(
          eq(payrollRunAdjustments.id, input.adjustmentId),
          eq(payrollRunAdjustments.runId, run.id),
          eq(payrollRunAdjustments.organizationId, access.organizationId),
        ),
      )
      .returning()
    if (!gone) throw lineNotFound()
    await workLines(tx, run, usesAttendance(access), gone.employeeId)
    const after = await changed(tx, access, run)
    await recordAudit(tx, access, {
      action: 'payroll_run.line_removed',
      entityType: 'payroll_run',
      entityId: run.id,
      reason: gone.reason,
      before: { adjustmentId: gone.id, kind: gone.kind, label: gone.label, amount: gone.amount },
      after: { net: after.net },
    })
  })
  return runView(db, access, input.runId)
}

// Days worked typed for one person (brick 15), when Rosters & attendance is off: every line is worked
// out again, since one person's days move everyone's share of the pool.
export async function setDays(
  db: Db,
  access: Access,
  raw: SetPayrollDaysInput,
): Promise<PayrollRunDetail> {
  requirePrepare(access)
  const input = setPayrollDaysSchema.parse(raw)
  if (usesAttendance(access)) throw daysFromAttendance()
  await db.transaction(async (tx) => {
    const { run, company } = await lockDraft(tx, access, input.runId, input.version)
    const person = (await inMonth(tx, run)).find((p) => p.id === input.employeeId)
    if (!person || !(await employeeIdsOn(tx, run.id)).includes(person.id)) throw employeeNotOnRun()
    if (person.engagement !== 'casual' && !person.serviceChargeEligible) {
      throw daysNotNeeded(person.fullName)
    }
    const inMonthDays = daysIn(monthBounds(run.month))
    if (input.days > inMonthDays) {
      throw daysTooMany(person.fullName, monthLabel(run.month, false), inMonthDays)
    }
    const [was] = await tx
      .select({ days: payrollRunDays.days })
      .from(payrollRunDays)
      .where(and(eq(payrollRunDays.runId, run.id), eq(payrollRunDays.employeeId, person.id)))
    await tx
      .insert(payrollRunDays)
      .values({
        organizationId: access.organizationId,
        runId: run.id,
        employeeId: person.id,
        days: input.days,
        setByMemberId: access.memberId,
        setByName: access.userName,
      })
      .onConflictDoUpdate({
        target: [payrollRunDays.runId, payrollRunDays.employeeId],
        set: {
          days: input.days,
          setByMemberId: access.memberId,
          setByName: access.userName,
          updatedAt: new Date(),
        },
      })
    await workLines(tx, run, false)
    const after = await changed(tx, access, run)
    // Days, never pay: the run's totals only.
    await recordAudit(tx, access, {
      action: 'payroll_run.days_set',
      entityType: 'payroll_run',
      entityId: run.id,
      before: { employeeId: person.id, days: was?.days ?? null },
      after: {
        employeeId: person.id,
        days: input.days,
        companyName: company.name,
        month: run.month,
        ...totalsOf(after),
      },
    })
  })
  return runView(db, access, input.runId)
}

export async function discardRun(
  db: Db,
  access: Access,
  raw: z.input<typeof discardPayrollRunSchema>,
): Promise<PayrollRunDetail> {
  requirePrepare(access)
  const input = discardPayrollRunSchema.parse(raw)
  await db.transaction(async (tx) => {
    const { run, company } = await lockDraft(tx, access, input.runId, input.version)
    await tx
      .update(payrollRuns)
      .set({
        status: 'discarded',
        discardedAt: new Date(),
        discardedByName: access.userName,
        discardReason: input.reason,
        version: run.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(payrollRuns.id, run.id))
    await recordAudit(tx, access, {
      action: 'payroll_run.discarded',
      entityType: 'payroll_run',
      entityId: run.id,
      reason: input.reason,
      before: { status: 'draft' },
      after: { status: 'discarded', companyName: company.name, month: run.month },
    })
  })
  return runView(db, access, input.runId)
}
