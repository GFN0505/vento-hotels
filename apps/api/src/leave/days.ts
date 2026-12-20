// Approved leave by person and day (spec: "Effects"): the roster blocks those days and shows them as
// On leave, attendance reads them as On leave rather than Absent, days worked leaves them out, and
// payroll takes a salaried person's unpaid days off gross. Every reader goes through here.
import { type CalendarDate, type LeaveType, leaveDates } from '@vento/shared'
import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { employeeHotels } from '../db/schema/employees.ts'
import { leaveRequests } from '../db/schema/leave.ts'

type Reader = Pick<Database, 'select'>
export type LeaveDay = { type: LeaveType; requestId: string }

// `${employeeId}|${date}` → the approved leave that day, from `from` to `to`; only `employeeIds`
// when given, or only people working at `propertyId`.
export async function approvedLeave(
  db: Reader,
  organizationId: string,
  from: CalendarDate,
  to: CalendarDate,
  only: { employeeIds?: readonly string[]; propertyId?: string } = {},
): Promise<Map<string, LeaveDay>> {
  if (only.employeeIds && only.employeeIds.length === 0) return new Map()
  const base = db
    .select({
      id: leaveRequests.id,
      employeeId: leaveRequests.employeeId,
      type: leaveRequests.type,
      firstDay: leaveRequests.firstDay,
      lastDay: leaveRequests.lastDay,
    })
    .from(leaveRequests)
  const where = and(
    eq(leaveRequests.organizationId, organizationId),
    eq(leaveRequests.status, 'approved'),
    lte(leaveRequests.firstDay, to),
    gte(leaveRequests.lastDay, from),
    only.employeeIds ? inArray(leaveRequests.employeeId, [...only.employeeIds]) : undefined,
  )
  const rows = only.propertyId
    ? await base
        .innerJoin(
          employeeHotels,
          and(
            eq(employeeHotels.employeeId, leaveRequests.employeeId),
            eq(employeeHotels.propertyId, only.propertyId),
          ),
        )
        .where(where)
    : await base.where(where)
  const out = new Map<string, LeaveDay>()
  for (const row of rows) {
    for (const date of leaveDates(row.firstDay, row.lastDay)) {
      if (date >= from && date <= to) {
        out.set(`${row.employeeId}|${date}`, { type: row.type, requestId: row.id })
      }
    }
  }
  return out
}
