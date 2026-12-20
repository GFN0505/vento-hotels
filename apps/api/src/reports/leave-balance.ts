// Leave balances (spec: stage-5-leave.md, "Report"): every active salaried employee of the hotel on
// the date, with their leave in that date's year by type: entitled, taken (brought in with the
// import and approved), waiting for approval and left; unpaid days alone. Behind Rosters & attendance,
// for whoever enters or approves leave.
import {
  formatRateDate,
  LEAVE_TYPE_LABELS,
  type LeaveBalance,
  PAID_LEAVE_TYPES,
} from '@vento/shared'
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { employeeHotels, employees } from '../db/schema/employees.ts'
import { leaveRequests } from '../db/schema/leave.ts'
import { balancesOf } from '../leave/balances.ts'
import { leaveDepartments } from '../leave/context.ts'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { type Body, col, type Reader, row, table } from './context.ts'

const n = (value: number) => String(value)

export async function leaveBalance(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  date: string,
): Promise<Body> {
  const year = Number(date.slice(0, 4))
  const departments = leaveDepartments(access)
  const people = await db
    .select({
      id: employees.id,
      entityId: employees.entityId,
      fullName: employees.fullName,
      jobTitle: employees.jobTitle,
    })
    .from(employees)
    .innerJoin(
      employeeHotels,
      and(eq(employeeHotels.employeeId, employees.id), eq(employeeHotels.propertyId, hotel.id)),
    )
    .where(
      and(
        eq(employees.organizationId, access.organizationId),
        eq(employees.engagement, 'salaried'),
        isNull(employees.archivedAt),
        // A head of department reads their own departments only.
        departments
          ? departments.length
            ? inArray(employees.department, [...departments])
            : sql`false`
          : undefined,
        lte(employees.startDate, date),
        or(isNull(employees.leftOn), gte(employees.leftOn, date)),
      ),
    )
    .orderBy(asc(employees.fullName))
  const balances = await balancesOf(db, access.organizationId, people, year)
  const away = await db
    .select({ employeeId: leaveRequests.employeeId })
    .from(leaveRequests)
    .innerJoin(
      employeeHotels,
      and(
        eq(employeeHotels.employeeId, leaveRequests.employeeId),
        eq(employeeHotels.propertyId, hotel.id),
      ),
    )
    .where(
      and(
        eq(leaveRequests.organizationId, access.organizationId),
        eq(leaveRequests.status, 'approved'),
        lte(leaveRequests.firstDay, date),
        gte(leaveRequests.lastDay, date),
      ),
    )
  const of = (id: string, type: LeaveBalance['type']) =>
    balances.get(id)?.balances.find((b) => b.type === type)
  const waiting = [...balances.values()].reduce(
    (t, b) => t + b.balances.reduce((s, x) => s + x.pending, 0),
    0,
  )
  const columns = [
    col('staff', 'Staff'),
    col('job', 'Job'),
    ...PAID_LEAVE_TYPES.flatMap((type) => {
      const name = LEAVE_TYPE_LABELS[type].replace(' leave', '')
      return type === 'annual'
        ? [
            col('annualEntitled', `${name} entitled`, 'count'),
            col('annualTaken', `${name} taken`, 'count'),
            col('annualPending', `${name} waiting`, 'count'),
            col('annualLeft', `${name} left`, 'count'),
          ]
        : [col(`${type}Taken`, `${name} taken`, 'count')]
    }),
    col('unpaid', 'Unpaid taken', 'count'),
  ]
  return {
    figures: [
      {
        label: 'On leave',
        value: String(new Set(away.map((a) => a.employeeId).filter((id) => balances.has(id))).size),
        kind: 'count',
        context: formatRateDate(date, false),
        tone: null,
      },
      {
        label: 'Waiting for approval',
        value: String(waiting),
        kind: 'count',
        context: 'days',
        tone: waiting > 0 ? 'amber' : null,
      },
      { label: 'Staff', value: String(people.length), kind: 'count', context: null, tone: null },
    ],
    tables: [
      table(
        columns,
        people.map((p) => {
          const cells: Record<string, string | null> = { staff: p.fullName, job: p.jobTitle }
          for (const type of PAID_LEAVE_TYPES) {
            const b = of(p.id, type)
            cells[`${type}Taken`] = n((b?.taken ?? 0) + (b?.broughtIn ?? 0))
            if (type === 'annual') {
              cells.annualEntitled = n(b?.entitled ?? 0)
              cells.annualPending = n(b?.pending ?? 0)
              cells.annualLeft = n(b?.left ?? 0)
            }
          }
          cells.unpaid = n(balances.get(p.id)?.unpaidTaken ?? 0)
          const left = of(p.id, 'annual')?.left ?? 0
          return row(cells, { tone: left < 0 ? 'rose' : null })
        }),
        { title: `Leave in ${year}`, empty: 'No salaried staff at this hotel on this date.' },
      ),
    ],
    notes: [
      'Days are calendar days from the first day of a leave to its last. Taken includes days brought in with the employees import.',
      "Entitlements are the company's, set on Leave › Entitlements; casual staff are paid by the day and have none.",
    ],
    source: `Leave approved and waiting · ${year}`,
    empty: null,
  }
}
