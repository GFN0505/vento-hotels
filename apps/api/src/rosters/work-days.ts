// Who worked when at a hotel, from its devices' clock-ins and outs, the published rosters and the
// corrections (spec rule "Attendance"): a clock-in belongs to its own date at the hotel, or to the
// night shift of the day before while that shift is still on; ins and outs pair in time order; the
// latest correction for a person and day stands over what the devices sent. Days worked per month
// (for brick 15) are the dates with a clock-in.
import {
  addDays,
  type CalendarDate,
  CLOCK_LATE_SYNC_MINUTES,
  calendarDateIn,
  instantAt,
  type LeaveType,
  pairPunches,
  type ShiftKind,
  type ShiftTimes,
  shiftInstants,
  workDateOf,
} from '@vento/shared'
import { and, eq, gte, lt, lte, sql } from 'drizzle-orm'
import { attendanceCorrections, clockEvents, rosterShifts, rosters } from '../db/schema/rosters.ts'
import { properties } from '../db/schema/tenancy.ts'
import { approvedLeave } from '../leave/days.ts'
import { type Reader, type Scope, settingsOf } from './context.ts'

export type Rostered = { shift: ShiftKind; start: Date; end: Date }
export type WorkDay = {
  rostered: Rostered | null
  clockIn: Date | null
  clockOut: Date | null
  corrected: { byName: string; reason: string; at: Date; memberId: string } | null
  // The day's clock-in or out was made offline, or reached Vento late (Attendance flags them).
  offline: boolean
  syncedLate: boolean
  // Brick 16: approved leave that day (On leave on Attendance, never a day worked).
  leave: LeaveType | null
}

const key = (employeeId: string, date: CalendarDate) => `${employeeId}|${date}`

// Published shifts at the hotel from `from` to `to`, by person and date.
export async function publishedShifts(
  db: Reader,
  scope: Scope,
  shifts: ShiftTimes,
  timeZone: string,
  from: CalendarDate,
  to: CalendarDate,
): Promise<Map<string, Rostered>> {
  const rows = await db
    .select({
      employeeId: rosterShifts.employeeId,
      date: rosterShifts.date,
      shift: rosterShifts.shift,
    })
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
        eq(rosterShifts.organizationId, scope.organizationId),
        eq(rosters.propertyId, scope.propertyId),
        eq(rosters.status, 'published'),
        gte(rosterShifts.date, from),
        lte(rosterShifts.date, to),
      ),
    )
  const out = new Map<string, Rostered>()
  for (const row of rows) {
    out.set(key(row.employeeId, row.date), {
      shift: row.shift,
      ...shiftInstants(row.date, shifts[row.shift], timeZone),
    })
  }
  return out
}

// Every person's days at the hotel from `from` to `to` that were rostered, clocked or corrected.
export async function workDays(
  db: Reader,
  scope: Scope,
  timeZone: string,
  from: CalendarDate,
  to: CalendarDate,
): Promise<Map<string, Map<CalendarDate, WorkDay>>> {
  const settings = await settingsOf(db, scope)
  const shifts = await publishedShifts(db, scope, settings.shifts, timeZone, addDays(from, -1), to)
  const start = instantAt(addDays(from, -1), '00:00', timeZone)
  const end = instantAt(addDays(to, 2), '00:00', timeZone)
  const punches = await db
    .select({
      employeeId: clockEvents.employeeId,
      kind: clockEvents.kind,
      at: clockEvents.at,
      offline: clockEvents.offline,
      deviceAt: clockEvents.deviceAt,
      createdAt: clockEvents.createdAt,
    })
    .from(clockEvents)
    .where(
      and(
        eq(clockEvents.organizationId, scope.organizationId),
        eq(clockEvents.propertyId, scope.propertyId),
        gte(clockEvents.at, start),
        lt(clockEvents.at, end),
      ),
    )
  // The latest correction per person and date.
  const corrections = await db
    .selectDistinctOn([attendanceCorrections.employeeId, attendanceCorrections.date], {
      employeeId: attendanceCorrections.employeeId,
      date: attendanceCorrections.date,
      clockIn: attendanceCorrections.clockIn,
      clockOut: attendanceCorrections.clockOut,
      reason: attendanceCorrections.reason,
      byName: attendanceCorrections.correctedByName,
      memberId: attendanceCorrections.correctedByMemberId,
      at: attendanceCorrections.createdAt,
    })
    .from(attendanceCorrections)
    .where(
      and(
        eq(attendanceCorrections.organizationId, scope.organizationId),
        eq(attendanceCorrections.propertyId, scope.propertyId),
        gte(attendanceCorrections.date, from),
        lte(attendanceCorrections.date, to),
      ),
    )
    .orderBy(
      attendanceCorrections.employeeId,
      attendanceCorrections.date,
      sql`${attendanceCorrections.createdAt} desc, ${attendanceCorrections.id} desc`,
    )
  // Approved leave of the hotel's staff (brick 16).
  const leave = await approvedLeave(db, scope.organizationId, from, to, {
    propertyId: scope.propertyId,
  })

  const out = new Map<string, Map<CalendarDate, WorkDay>>()
  const day = (employeeId: string, date: CalendarDate): WorkDay => {
    let days = out.get(employeeId)
    if (!days) {
      days = new Map()
      out.set(employeeId, days)
    }
    let found = days.get(date)
    if (!found) {
      found = {
        rostered: shifts.get(key(employeeId, date)) ?? null,
        clockIn: null,
        clockOut: null,
        corrected: null,
        offline: false,
        syncedLate: false,
        leave: leave.get(key(employeeId, date))?.type ?? null,
      }
      days.set(date, found)
    }
    return found
  }
  for (const k of [...shifts.keys(), ...leave.keys()]) {
    const [employeeId = '', date = ''] = k.split('|')
    if (date >= from && date <= to) day(employeeId, date)
  }
  const flags = new Map<string, { offline: boolean; late: boolean }>()
  for (const p of punches) {
    flags.set(`${p.employeeId}|${p.at.getTime()}`, {
      offline: p.offline,
      late: p.createdAt.getTime() - p.deviceAt.getTime() > CLOCK_LATE_SYNC_MINUTES * 60_000,
    })
  }
  const flagOf = (employeeId: string, at: Date | null) =>
    at ? flags.get(`${employeeId}|${at.getTime()}`) : undefined
  const byPerson = new Map<string, { kind: 'in' | 'out'; at: Date }[]>()
  for (const p of punches) byPerson.set(p.employeeId, [...(byPerson.get(p.employeeId) ?? []), p])
  for (const [employeeId, list] of byPerson) {
    for (const pair of pairPunches(list)) {
      if (!pair.in) continue
      const local = calendarDateIn(timeZone, pair.in)
      const before = shifts.get(key(employeeId, addDays(local, -1))) ?? null
      const date = workDateOf(pair.in, timeZone, before)
      if (date < from || date > to) continue
      const d = day(employeeId, date)
      // Pairs come in time order: the first clock-in of the day stands, the last pair's out (or
      // none yet) closes it.
      if (!d.clockIn) d.clockIn = pair.in
      d.clockOut = pair.out
      for (const f of [flagOf(employeeId, pair.in), flagOf(employeeId, pair.out)]) {
        if (f?.offline) d.offline = true
        if (f?.late) d.syncedLate = true
      }
    }
  }
  for (const c of corrections) {
    const d = day(c.employeeId, c.date)
    d.clockIn = c.clockIn
    d.clockOut = c.clockOut
    d.corrected = { byName: c.byName, reason: c.reason, at: c.at, memberId: c.memberId }
  }
  return out
}

// Days worked per employee in a month across the group's hotels (brick 15 reads it): the distinct
// dates with a clock-in, after corrections, leaving out days of approved leave (brick 16). Only
// hotels with clock-ins or corrections that month are read.
export async function daysWorked(
  db: Reader,
  organizationId: string,
  month: string,
  employeeIds?: readonly string[],
): Promise<Map<string, number>> {
  const first = `${month}-01`
  const [y, m] = month.split('-').map(Number) as [number, number]
  const last = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
  const hotels = await db
    .select({ id: properties.id, timeZone: properties.timeZone })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, organizationId),
        sql`(exists (select 1 from ${clockEvents} c where c.organization_id = ${properties.organizationId}
            and c.property_id = ${properties.id}
            and c.at >= ${`${addDays(first, -1)}T00:00:00Z`}::timestamptz
            and c.at < ${`${addDays(last, 2)}T00:00:00Z`}::timestamptz)
          or exists (select 1 from ${attendanceCorrections} a where a.organization_id = ${properties.organizationId}
            and a.property_id = ${properties.id} and a.date between ${first}::date and ${last}::date))`,
      ),
    )
  const wanted = employeeIds ? new Set(employeeIds) : null
  const dates = new Map<string, Set<string>>()
  for (const hotel of hotels) {
    const days = await workDays(
      db,
      { organizationId, propertyId: hotel.id },
      hotel.timeZone,
      first,
      last,
    )
    for (const [employeeId, byDate] of days) {
      if (wanted && !wanted.has(employeeId)) continue
      for (const [date, d] of byDate) {
        // A day of approved leave is never a day worked (brick 16).
        if (!d.clockIn || d.leave) continue
        const set = dates.get(employeeId) ?? new Set<string>()
        set.add(date)
        dates.set(employeeId, set)
      }
    }
  }
  const out = new Map<string, number>()
  if (wanted) for (const id of wanted) out.set(id, dates.get(id)?.size ?? 0)
  for (const [id, set] of dates) out.set(id, set.size)
  return out
}
