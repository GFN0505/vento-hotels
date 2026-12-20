// Checks before a run is sent or approved (review findings): cumulative PAYE reads the company's
// earlier runs this tax year, so months go in order, and the lines must still rest on the earlier
// runs and the pay rules they were worked out from. Otherwise the run goes back to be recalculated.
import { dec } from '@vento/shared'
import { and, eq, gt, gte, inArray, lt, lte, min } from 'drizzle-orm'
import { payrollRules } from '../db/schema/employees.ts'
import { payrollRunLines, payrollRunPools, payrollRuns } from '../db/schema/payroll.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { RunRow, Tx } from './context.ts'
import { earlierMonthOpen, laterMonthApproved, recalculateFirst } from './errors.ts'
import { unpaidLeaveFor } from './unpaid-leave.ts'
import { earlierOf, inMonth, planShares } from './work.ts'

const sameYear = (run: RunRow) => [
  eq(payrollRuns.organizationId, run.organizationId),
  eq(payrollRuns.entityId, run.entityId),
  gte(payrollRuns.month, `${run.month.slice(0, 4)}-01`),
  lte(payrollRuns.month, `${run.month.slice(0, 4)}-12`),
]

// An earlier month of the tax year still in draft or waiting, or a later one already approved.
export async function requireInOrder(tx: Tx, run: RunRow): Promise<void> {
  const [open] = await tx
    .select({ month: payrollRuns.month })
    .from(payrollRuns)
    .where(
      and(
        ...sameYear(run),
        lt(payrollRuns.month, run.month),
        inArray(payrollRuns.status, ['draft', 'reviewed']),
      ),
    )
    .orderBy(payrollRuns.month)
    .limit(1)
  if (open) throw earlierMonthOpen(open.month)
  const [later] = await tx
    .select({ month: payrollRuns.month })
    .from(payrollRuns)
    .where(
      and(
        ...sameYear(run),
        gt(payrollRuns.month, run.month),
        inArray(payrollRuns.status, ['approved', 'paid']),
      ),
    )
    .limit(1)
  if (later) throw laterMonthApproved(later.month)
}

// The lines were worked out from the earlier runs and the rule versions there are now.
export async function requireFresh(tx: Tx, run: RunRow): Promise<void> {
  const lines = await tx.select().from(payrollRunLines).where(eq(payrollRunLines.runId, run.id))
  const [worked] = await tx
    .select({ at: min(payrollRunLines.createdAt) })
    .from(payrollRunLines)
    .where(eq(payrollRunLines.runId, run.id))
  // Rules are versioned, never edited: a version added since the lines were worked may apply.
  if (worked?.at) {
    const [added] = await tx
      .select({ id: payrollRules.id })
      .from(payrollRules)
      .where(
        and(
          eq(payrollRules.organizationId, run.organizationId),
          lte(payrollRules.effectiveFrom, run.periodEnd),
          gt(payrollRules.createdAt, worked.at),
        ),
      )
      .limit(1)
    if (added) throw recalculateFirst('the pay rules changed.')
  }
  for (const line of lines) {
    const earlier = await earlierOf(tx, run, line.employeeId)
    const before = {
      gross: dec(line.ytdGross).minus(line.gross).minus(line.additions),
      paye: dec(line.ytdPaye).minus(line.paye),
      pension: dec(line.ytdPension).minus(line.pension),
    }
    if (
      !before.gross.equals(earlier.gross) ||
      !before.paye.equals(earlier.paye) ||
      !before.pension.equals(earlier.pension)
    ) {
      throw recalculateFirst('an earlier run or year to date changed.')
    }
  }
}

// Brick 15: the days worked and each hotel's pool are still what the lines were worked from (a night
// audit or a correction posted since, an attendance correction, a retained % changed, the switch
// turned on or off); brick 16: the unpaid leave taken off.
export async function requireSharesFresh(tx: Tx, run: RunRow, attendance: boolean): Promise<void> {
  const lines = await tx.select().from(payrollRunLines).where(eq(payrollRunLines.runId, run.id))
  const stored = await tx.select().from(payrollRunPools).where(eq(payrollRunPools.runId, run.id))
  const people = await inMonth(tx, run)
  const plan = await planShares(tx, run, people, attendance)
  // Brick 16: the unpaid leave the lines took off is still what is approved and not yet paid.
  const unpaid = await unpaidLeaveFor(tx, run, people, attendance)
  for (const line of lines) {
    const want = (unpaid.get(line.employeeId) ?? []).slice(0, line.days)
    if (want.join() !== line.unpaidLeaveDates.join()) {
      throw recalculateFirst(`unpaid leave for ${line.fullName} changed.`)
    }
  }
  const names = new Map(
    (
      await tx
        .select({ id: properties.id, name: properties.name })
        .from(properties)
        .where(eq(properties.organizationId, run.organizationId))
    ).map((p) => [p.id, p.name]),
  )
  // Names the hotel, so HR knows where to look: its pool, or the days of someone working there.
  const changedAt = (hotelId: string | null | undefined) =>
    recalculateFirst(
      `the service charge or days worked at ${names.get(hotelId ?? '') ?? 'a hotel'} changed.`,
    )
  for (const line of lines) {
    const hotel =
      plan.shareHotel.get(line.employeeId) ??
      line.serviceChargePropertyId ??
      plan.hotels.get(line.employeeId)?.[0]
    const days = plan.days.get(line.employeeId)
    if ((days?.days ?? null) !== line.daysWorked || (days?.from ?? null) !== line.daysFrom) {
      throw changedAt(hotel)
    }
    if (!dec(plan.shares.get(line.employeeId) ?? '0').equals(line.serviceChargeShare)) {
      throw changedAt(hotel)
    }
  }
  for (const pool of plan.pools) {
    const was = stored.find((p) => p.propertyId === pool.propertyId)
    const same = was
      ? dec(was.collected).equals(pool.collected) &&
        dec(was.retainedPercent).equals(pool.retainedPercent)
      : dec(pool.collected).isZero()
    if (!same) throw changedAt(pool.propertyId)
  }
}
