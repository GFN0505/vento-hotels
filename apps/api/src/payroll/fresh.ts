// Checks before a run is sent or approved (review findings): cumulative PAYE reads the company's
// earlier runs this tax year, so months go in order, and the lines must still rest on the earlier
// runs and the pay rules they were worked out from. Otherwise the run goes back to be recalculated.
import { dec } from '@vento/shared'
import { and, eq, gt, gte, inArray, lt, lte, min } from 'drizzle-orm'
import { payrollRules } from '../db/schema/employees.ts'
import { payrollRunLines, payrollRuns } from '../db/schema/payroll.ts'
import type { RunRow, Tx } from './context.ts'
import { earlierMonthOpen, laterMonthApproved, recalculateFirst } from './errors.ts'
import { earlierOf } from './work.ts'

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
