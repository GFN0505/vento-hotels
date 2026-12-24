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
// Round 2 D34: the reason is kept on the run with the figures it was given on, the run's page shows
// the warning whenever its figures are short (a draft made before the check too), and Send for
// approval is refused (ATTENDANCE_NOT_ACKNOWLEDGED) until it is acknowledged at those figures.

import { createHash } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import {
  dec,
  type PayrollAttendanceWarning,
  SERVICE_CHARGE_ATTENDANCE_MIN_PERCENT,
} from '@vento/shared'
import { and, count, eq, gte, inArray, lte, max } from 'drizzle-orm'
import type { employees } from '../db/schema/employees.ts'
import { rosterShifts, rosters } from '../db/schema/rosters.ts'
import { properties } from '../db/schema/tenancy.ts'
import { daysEmployed } from './calc.ts'
import { monthBounds, type RunRow, type Tx } from './context.ts'
import { daysFor, poolInputs } from './service-charge.ts'

type EmployeeRow = typeof employees.$inferSelect
type CoverageReader = Pick<Tx, 'select' | 'selectDistinctOn' | 'execute'>

export type AttendanceCoverage = {
  counted: number
  expected: number
  basis: 'roster' | 'elapsed'
  // Days came from Attendance (Rosters & attendance on).
  fromAttendance: boolean
  people: { name: string; days: number; expected: number }[]
  // Round 2 D34 review: who is short and by how much, so an acknowledgement given for one set of
  // people never holds for another with the same totals.
  shortHash: string
}

// SHA-256 of the short people (employee id, days, expected), in id order.
export function shortPeopleHash(rows: readonly { id: string; days: number; expected: number }[]) {
  const lines = [...rows]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((r) => `${r.id}:${r.days}:${r.expected}`)
  return createHash('sha256').update(lines.join('\n')).digest('hex')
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
  tx: CoverageReader,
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
    return { id: p.id, name: p.fullName, days: Math.min(worked, expected), expected }
  })
  const short = rows.filter(
    (r) => r.days * 100 < r.expected * SERVICE_CHARGE_ATTENDANCE_MIN_PERCENT,
  )
  return {
    counted: rows.reduce((sum, r) => sum + r.days, 0),
    expected: rows.reduce((sum, r) => sum + r.expected, 0),
    basis,
    fromAttendance: attendance,
    people: short.map(({ name, days: worked, expected }) => ({ name, days: worked, expected })),
    shortHash: shortPeopleHash(short),
  }
}

export const coverageShort = (c: AttendanceCoverage | null): c is AttendanceCoverage =>
  c !== null && c.counted * 100 < c.expected * SERVICE_CHARGE_ATTENDANCE_MIN_PERCENT

const daysWord = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

// "Attendance covers 12 of 230 rostered days for the people sharing service charge."
const basisWords = (c: AttendanceCoverage) =>
  c.basis === 'roster' ? 'rostered days' : 'days so far this month'

const shortMessage = (c: AttendanceCoverage) =>
  `Days worked cover ${c.counted} of ${c.expected} ${basisWords(c)} for the people sharing service charge, so each share would be too large. Check Attendance first, or give a reason to share it on these days.`

// The first ten people furthest short, for the warning.
const furthestShort = (c: AttendanceCoverage) =>
  [...c.people]
    .sort((a, b) => a.days / Math.max(a.expected, 1) - b.days / Math.max(b.expected, 1))
    .slice(0, 10)
    .map((p) => ({ name: p.name, days: daysWord(p.days), expected: daysWord(p.expected) }))

export function attendanceShortError(c: AttendanceCoverage): ORPCError<'CONFLICT', unknown> {
  return new ORPCError('CONFLICT', {
    message: shortMessage(c),
    data: {
      code: 'ATTENDANCE_SHORT',
      counted: c.counted,
      expected: c.expected,
      basis: c.basis,
      fromAttendance: c.fromAttendance,
      peopleShort: c.people.length,
      people: furthestShort(c),
    },
  })
}

// The acknowledgement a run holds (round 2 D34): the reason, who and when, and the figures it was
// given on. A Recalculate that lands on other figures asks again.
export type AttendanceAck = {
  attendanceAckReason: string | null
  attendanceAckByMemberId: string | null
  attendanceAckByName: string | null
  attendanceAckAt: Date | null
  attendanceAckCounted: number | null
  attendanceAckExpected: number | null
  attendanceAckPeopleHash: string | null
}

const NO_ACK: AttendanceAck = {
  attendanceAckReason: null,
  attendanceAckByMemberId: null,
  attendanceAckByName: null,
  attendanceAckAt: null,
  attendanceAckCounted: null,
  attendanceAckExpected: null,
  attendanceAckPeopleHash: null,
}

// The run's acknowledgement still stands for these figures.
export const ackHolds = (run: AttendanceAck, c: AttendanceCoverage): boolean =>
  run.attendanceAckReason !== null &&
  run.attendanceAckCounted === c.counted &&
  run.attendanceAckExpected === c.expected &&
  run.attendanceAckPeopleHash === c.shortHash

// The check, in the run's transaction: refused without a reason (unless the run already holds an
// acknowledgement for these same figures), else what the audit records and what the run keeps.
export async function requireAttendanceCovered(
  tx: Tx,
  run: RunRow,
  people: readonly EmployeeRow[],
  attendance: boolean,
  reason: string | undefined,
  by: { memberId: string; name: string },
): Promise<{
  ack: AttendanceAck
  audit: {
    attendanceShort: Omit<AttendanceCoverage, 'people' | 'fromAttendance' | 'shortHash'> & {
      people: number
    }
    exception: 'service_charge_attendance_short'
    entityId: string
  } | null
}> {
  const coverage = await attendanceCoverage(tx, run, people, attendance)
  // Covered now: an old acknowledgement no longer applies.
  if (!coverageShort(coverage)) return { ack: NO_ACK, audit: null }
  if (!reason && ackHolds(run, coverage)) return { ack: ackOf(run), audit: null }
  if (!reason) throw attendanceShortError(coverage)
  return {
    ack: {
      attendanceAckReason: reason,
      attendanceAckByMemberId: by.memberId,
      attendanceAckByName: by.name,
      attendanceAckAt: new Date(),
      attendanceAckCounted: coverage.counted,
      attendanceAckExpected: coverage.expected,
      attendanceAckPeopleHash: coverage.shortHash,
    },
    audit: {
      attendanceShort: {
        counted: coverage.counted,
        expected: coverage.expected,
        basis: coverage.basis,
        people: coverage.people.length,
      },
      // On the company section of the owner's daily report, so an override never passes unseen.
      exception: 'service_charge_attendance_short',
      entityId: run.entityId,
    },
  }
}

const ackOf = (run: AttendanceAck): AttendanceAck => ({
  attendanceAckReason: run.attendanceAckReason,
  attendanceAckByMemberId: run.attendanceAckByMemberId,
  attendanceAckByName: run.attendanceAckByName,
  attendanceAckAt: run.attendanceAckAt,
  attendanceAckCounted: run.attendanceAckCounted,
  attendanceAckExpected: run.attendanceAckExpected,
  attendanceAckPeopleHash: run.attendanceAckPeopleHash,
})

// Send for approval (round 2 D34): a run whose figures are short goes only once the warning was
// acknowledged with a reason at those figures, whenever the draft was made (a draft from before
// the check, or one whose attendance changed since, is asked here, on the server).
export async function requireAttendanceAcknowledged(
  tx: Tx,
  run: RunRow,
  people: readonly EmployeeRow[],
  attendance: boolean,
): Promise<{ byName: string | null; at: string | null; counted: number; expected: number } | null> {
  const coverage = await attendanceCoverage(tx, run, people, attendance)
  if (!coverageShort(coverage)) return null
  // Acknowledged at these figures: who and when go on the submitted audit event.
  if (ackHolds(run, coverage)) {
    return {
      byName: run.attendanceAckByName,
      at: run.attendanceAckAt?.toISOString() ?? null,
      counted: coverage.counted,
      expected: coverage.expected,
    }
  }
  const short = attendanceShortError(coverage)
  throw new ORPCError('CONFLICT', {
    message: `Attendance looks incomplete: days worked cover ${coverage.counted} of ${coverage.expected} ${basisWords(coverage)} for the people sharing service charge. Check Attendance, or acknowledge the warning with a reason, before sending for approval.`,
    data: { ...(short.data as object), code: 'ATTENDANCE_NOT_ACKNOWLEDGED' },
  })
}

// The warning on an open run's page, worked out now (round 2 D34): so a draft prepared before the
// check, or whose attendance changed since, shows it too.
export async function attendanceWarning(
  db: CoverageReader,
  run: RunRow,
  people: readonly EmployeeRow[],
  attendance: boolean,
): Promise<PayrollAttendanceWarning | null> {
  const coverage = await attendanceCoverage(db, run, people, attendance)
  if (!coverageShort(coverage)) return null
  const held = ackHolds(run, coverage)
  return {
    message: shortMessage(coverage),
    counted: coverage.counted,
    expected: coverage.expected,
    basis: coverage.basis,
    fromAttendance: coverage.fromAttendance,
    people: furthestShort(coverage),
    peopleShort: coverage.people.length,
    acknowledged:
      held && run.attendanceAckReason && run.attendanceAckByName && run.attendanceAckAt
        ? {
            reason: run.attendanceAckReason,
            byName: run.attendanceAckByName,
            at: run.attendanceAckAt.toISOString(),
          }
        : null,
  }
}
