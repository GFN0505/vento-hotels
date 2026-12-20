// Unpaid leave on a run (brick 16, spec: stage-5-leave.md "Effects"): a salaried person's approved
// unpaid leave days up to the run's month end, while they were employed, that no approved or paid run
// has taken off pay yet. So a day approved after its month's run was approved is taken in the next
// run. Only with Rosters & attendance on (leave sits behind it); casuals are paid by the day anyway.
import { type CalendarDate, leaveDates } from '@vento/shared'
import { and, eq, inArray, lte } from 'drizzle-orm'
import type { employees } from '../db/schema/employees.ts'
import { leaveRequests } from '../db/schema/leave.ts'
import { payrollRunLines, payrollRuns } from '../db/schema/payroll.ts'
import { monthBounds, type RunRow, type Tx } from './context.ts'

type EmployeeRow = typeof employees.$inferSelect

export async function unpaidLeaveFor(
  tx: Pick<Tx, 'select'>,
  run: RunRow,
  people: readonly EmployeeRow[],
  attendance: boolean,
): Promise<Map<string, CalendarDate[]>> {
  const out = new Map<string, CalendarDate[]>()
  const salaried = people.filter((p) => p.engagement !== 'casual')
  if (!attendance || salaried.length === 0) return out
  const { last } = monthBounds(run.month)
  const ids = salaried.map((p) => p.id)
  const requests = await tx
    .select({
      employeeId: leaveRequests.employeeId,
      firstDay: leaveRequests.firstDay,
      lastDay: leaveRequests.lastDay,
    })
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.organizationId, run.organizationId),
        inArray(leaveRequests.employeeId, ids),
        eq(leaveRequests.type, 'unpaid'),
        eq(leaveRequests.status, 'approved'),
        lte(leaveRequests.firstDay, last),
      ),
    )
  if (requests.length === 0) return out
  const taken = await tx
    .select({ employeeId: payrollRunLines.employeeId, dates: payrollRunLines.unpaidLeaveDates })
    .from(payrollRunLines)
    .innerJoin(payrollRuns, eq(payrollRuns.id, payrollRunLines.runId))
    .where(
      and(
        eq(payrollRunLines.organizationId, run.organizationId),
        inArray(payrollRunLines.employeeId, ids),
        inArray(payrollRuns.status, ['approved', 'paid']),
      ),
    )
  const done = new Set(taken.flatMap((t) => t.dates.map((d) => `${t.employeeId}|${d}`)))
  for (const person of salaried) {
    const dates = requests
      .filter((r) => r.employeeId === person.id)
      .flatMap((r) => leaveDates(r.firstDay, r.lastDay))
      .filter(
        (d) =>
          d <= last &&
          d >= person.startDate &&
          (person.leftOn === null || d <= person.leftOn) &&
          !done.has(`${person.id}|${d}`),
      )
      .sort()
    if (dates.length) out.set(person.id, [...new Set(dates)])
  }
  return out
}
