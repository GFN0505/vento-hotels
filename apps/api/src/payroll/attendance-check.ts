// D34 (stage-6 test fixes): service charge is shared by days worked, so a run whose days cover far
// fewer days than expected would hand one person a month's share for a day. Before Prepare or
// Recalculate shares it, the days counted for the sharers (each capped at what was expected of
// them) are compared with what was expected:
// - Rosters & attendance on, with published shifts in the month to date: the rostered shifts.
// - Otherwise (no roster, or the switch off and days typed or assumed): the days elapsed in the
//   month to date while each person was employed.
// Below SERVICE_CHARGE_ATTENDANCE_MIN_PERCENT it stops with ATTENDANCE_SHORT unless a reason is
// given; the reason and the figures go on the run's audit event. Nothing is checked when there's
// no service charge to share.

import { ORPCError } from '@orpc/server'
import { dec, SERVICE_CHARGE_ATTENDANCE_MIN_PERCENT } from '@vento/shared'
import { and, count, eq, gte, inArray, lte, max } from 'drizzle-orm'
import type { employees } from '../db/schema/employees.ts'
import { rosterShifts, rosters } from '../db/schema/rosters.ts'
import { properties } from '../db/schema/tenancy.ts'
import { daysEmployed } from './calc.ts'
import { monthBounds, type RunRow, type Tx } from './context.ts'
import { daysFor, poolInputs } from './service-charge.ts'

type EmployeeRow = typeof employees.$inferSelect

export type AttendanceCoverage = {
  counted: number
  expected: number
  basis: 'roster' | 'elapsed'
  people: { name: string; days: number; expected: number }[]
}

// Published shifts per employee from `first` to `through`, across the group's hotels.
async function rosteredShifts(
  tx: Pick<Tx, 'select'>,
  run: RunRow,
  ids: string[],
  first: string,
  through: string,
): Promise<Map<string, number>> {
  const rows = await tx
    .select({ employeeId: rosterShifts.employeeId, n: count() })
    .from(rosterShifts)
    .innerJoin(
      rosters,
      and(
        eq(rosters.id, rosterShifts.rosterId),
        eq(rosters.organizationId, rosterShifts.organizationId),
      ),
    )
    .where(
      and(
        eq(rosterShifts.organizationId, run.organizationId),
        eq(rosters.status, 'published'),
        inArray(rosterShifts.employeeId, ids),
        gte(rosterShifts.date, first),
        lte(rosterShifts.date, through),
      ),
    )
    .groupBy(rosterShifts.employeeId)
  return new Map(rows.map((r) => [r.employeeId, Number(r.n)]))
}

// "Today" for the run: the latest business date of the company's hotels with service charge to
// share (business dates, not the wall clock: a hotel's day ends at its night audit, in its time zone).
async function sharingBusinessDate(
  tx: Pick<Tx, 'select'>,
  run: RunRow,
  propertyIds: string[],
): Promise<string | null> {
  const [row] = await tx
    .select({ date: max(properties.businessDate) })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, run.organizationId),
        eq(properties.entityId, run.entityId),
        inArray(properties.id, propertyIds),
      ),
    )
  return row?.date ?? null
}

// How much of the expected days the sharers' days cover, or null when there's nothing to share.
export async function attendanceCoverage(
  tx: Tx,
  run: RunRow,
  people: readonly EmployeeRow[],
  attendance: boolean,
): Promise<AttendanceCoverage | null> {
  const sharers = people.filter((p) => p.serviceChargeEligible)
  if (sharers.length === 0) return null
  const pools = (await poolInputs(tx, run)).filter((p) => dec(p.collected).greaterThan(0))
  if (pools.length === 0) return null
  const today = await sharingBusinessDate(
    tx,
    run,
    pools.map((p) => p.propertyId),
  )
  if (!today) return null
  const { first, last } = monthBounds(run.month)
  // biome-ignore lint/complexity/useMathMinMax: ISO date strings, not numbers.
  const through = today < last ? today : last
  if (through < first) return null
  const days = await daysFor(tx, run, sharers, attendance)
  const rostered = attendance
    ? await rosteredShifts(
        tx,
        run,
        sharers.map((p) => p.id),
        first,
        through,
      )
    : new Map<string, number>()
  const basis = rostered.size > 0 ? 'roster' : 'elapsed'
  const rows = sharers.map((p) => {
    const expected =
      basis === 'roster' ? (rostered.get(p.id) ?? 0) : daysEmployed({ first, last: through }, p)
    const worked = days.get(p.id)?.days ?? 0
    return { name: p.fullName, days: Math.min(worked, expected), expected }
  })
  return {
    counted: rows.reduce((sum, r) => sum + r.days, 0),
    expected: rows.reduce((sum, r) => sum + r.expected, 0),
    basis,
    people: rows.filter((r) => r.days * 100 < r.expected * SERVICE_CHARGE_ATTENDANCE_MIN_PERCENT),
  }
}

export const coverageShort = (c: AttendanceCoverage | null): c is AttendanceCoverage =>
  c !== null && c.counted * 100 < c.expected * SERVICE_CHARGE_ATTENDANCE_MIN_PERCENT

const daysWord = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

// "Attendance covers 12 of 230 rostered days for the people sharing service charge."
export function attendanceShortError(c: AttendanceCoverage): ORPCError<'CONFLICT', unknown> {
  const of = c.basis === 'roster' ? 'rostered days' : 'days so far this month'
  return new ORPCError('CONFLICT', {
    message: `Days worked cover ${c.counted} of ${c.expected} ${of} for the people sharing service charge, so each share would be too large. Check Attendance first, or give a reason to share it on these days.`,
    data: {
      code: 'ATTENDANCE_SHORT',
      counted: c.counted,
      expected: c.expected,
      basis: c.basis,
      // The first ten people furthest short, for the warning.
      people: [...c.people]
        .sort((a, b) => a.days / Math.max(a.expected, 1) - b.days / Math.max(b.expected, 1))
        .slice(0, 10)
        .map((p) => ({ name: p.name, days: daysWord(p.days), expected: daysWord(p.expected) })),
    },
  })
}

// The check, in the run's transaction: refused without a reason, else what the audit records.
export async function requireAttendanceCovered(
  tx: Tx,
  run: RunRow,
  people: readonly EmployeeRow[],
  attendance: boolean,
  reason: string | undefined,
): Promise<{
  attendanceShort: Omit<AttendanceCoverage, 'people'> & { people: number }
  exception: 'service_charge_attendance_short'
  entityId: string
} | null> {
  const coverage = await attendanceCoverage(tx, run, people, attendance)
  if (!coverageShort(coverage)) return null
  if (!reason) throw attendanceShortError(coverage)
  return {
    attendanceShort: {
      counted: coverage.counted,
      expected: coverage.expected,
      basis: coverage.basis,
      people: coverage.people.length,
    },
    // On the company section of the owner's daily report, so an override never passes unseen.
    exception: 'service_charge_attendance_short',
    entityId: run.entityId,
  }
}
