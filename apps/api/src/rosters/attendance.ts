// Attendance for one hotel and date (design #44 Attendance from clock-ins; spec rule "Attendance"):
// everyone rostered that day, clocked in or corrected, with on time, late (after the hotel's grace),
// absent, not rostered or not in yet, and who is on duty. Paged by the server. Corrections are by HR
// or the GM (`attendance.correct`) with a reason, never on their own record, appended (the latest
// stands) and written as the exception `attendance_corrected` for the owner's report.
import { ORPCError } from '@orpc/server'
import {
  type Attendance,
  type AttendanceInput,
  type AttendanceRow,
  addDays,
  addMonths,
  attendanceDay,
  attendanceInputSchema,
  type CorrectAttendanceInput,
  calendarDateIn,
  correctAttendanceSchema,
  formatRateDate,
  instantAt,
  monthLabel,
  shiftSpan,
  wallClock,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { employeeHotels, employees } from '../db/schema/employees.ts'
import { payrollRuns } from '../db/schema/payroll.ts'
import { attendanceCorrections } from '../db/schema/rosters.ts'
import { holdBookingHotel } from '../reservations/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  type Db,
  hotelFor,
  ownEmployeeId,
  type Reader,
  requireCorrect,
  requireRead,
  settingsOf,
  type Tx,
} from './context.ts'
import { employeeNotFound, ownAttendance, payrollClosed } from './errors.ts'
import { type WorkDay, workDays } from './work-days.ts'

const STATUS_ORDER = {
  late: 0,
  absent: 1,
  due: 2,
  on_time: 3,
  not_rostered: 4,
  on_leave: 5,
} as const

export async function attendanceOf(
  db: Reader,
  access: Access,
  raw: AttendanceInput,
): Promise<Attendance> {
  requireRead(access)
  const input = attendanceInputSchema.parse(raw)
  const hotel = await hotelFor(db, access, input.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const [settings, days, own] = await Promise.all([
    settingsOf(db, scope),
    workDays(db, scope, hotel.timeZone, input.date, input.date),
    ownEmployeeId(db, access),
  ])
  const ids = [...days.keys()]
  const people = ids.length
    ? await db
        .select({
          id: employees.id,
          fullName: employees.fullName,
          staffNumber: employees.staffNumber,
          department: employees.department,
        })
        .from(employees)
        .where(and(eq(employees.organizationId, access.organizationId), inArray(employees.id, ids)))
    : []
  const now = new Date()
  const time = (at: Date | null) => (at ? wallClock(at, hotel.timeZone) : null)
  const canCorrect = can(access, 'attendance.correct') && !access.deviceId
  const rows: AttendanceRow[] = []
  for (const person of people) {
    const d = days.get(person.id)?.get(input.date)
    if (!d) continue
    const status = attendanceDay({
      ...d,
      graceMinutes: settings.graceMinutes,
      now,
      onLeave: d.leave !== null,
    })
    rows.push({
      employeeId: person.id,
      fullName: person.fullName,
      staffNumber: person.staffNumber,
      department: person.department,
      shift: d.rostered?.shift ?? null,
      rostered: d.rostered ? shiftSpan(settings.shifts[d.rostered.shift]) : null,
      clockIn: time(d.clockIn),
      clockOut: time(d.clockOut),
      ...status,
      leaveType: d.leave,
      corrected: d.corrected
        ? {
            byName: d.corrected.byName,
            reason: d.corrected.reason,
            at: d.corrected.at.toISOString(),
          }
        : null,
      offline: d.offline,
      syncedLate: d.syncedLate,
      canCorrect: canCorrect && person.id !== own,
    })
  }
  rows.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      (a.rostered ?? '').localeCompare(b.rostered ?? '') ||
      a.fullName.localeCompare(b.fullName),
  )
  const summary = {
    rostered: rows.filter((r) => r.shift).length,
    clockedIn: rows.filter((r) => r.clockIn).length,
    late: rows.filter((r) => r.status === 'late').length,
    absent: rows.filter((r) => r.status === 'absent').length,
    onDuty: rows.filter((r) => r.onDuty).length,
    notRostered: rows.filter((r) => r.status === 'not_rostered').length,
    onLeave: rows.filter((r) => r.status === 'on_leave').length,
  }
  const shown = rows.filter((r) =>
    input.show === 'on_duty' ? r.onDuty : input.show ? r.status === input.show : true,
  )
  const offset = (input.page - 1) * input.pageSize
  return {
    items: shown.slice(offset, offset + input.pageSize),
    page: input.page,
    pageSize: input.pageSize,
    total: shown.length,
    date: input.date,
    timeZone: hotel.timeZone,
    graceMinutes: settings.graceMinutes,
    summary,
    canCorrect,
  }
}

const notYet = () =>
  new ORPCError('BAD_REQUEST', {
    message: "That day hasn't come yet. Correct it once it has.",
    data: { code: 'BAD_REQUEST', field: 'date' },
  })

export async function correctAttendance(
  db: Db,
  access: Access,
  raw: CorrectAttendanceInput,
): Promise<{ ok: true }> {
  requireCorrect(access)
  const input = correctAttendanceSchema.parse(raw)
  await db.transaction((tx) => writeCorrection(tx, access, input))
  return { ok: true }
}

type Correction = ReturnType<typeof correctAttendanceSchema.parse>

// The correction and its exception. The demo seed dates its own to the day its owner's report covers
// (`options`); everyone else's is now, on the hotel's business date.
export async function writeCorrection(
  tx: Tx,
  access: Access,
  input: Correction,
  options: { at?: Date; businessDate?: string } = {},
): Promise<void> {
  const hotel = await holdBookingHotel(tx, access, input.propertyId)
  if (input.date > calendarDateIn(hotel.timeZone)) throw notYet()
  const [person] = await tx
    .select({ id: employees.id, fullName: employees.fullName, entityId: employees.entityId })
    .from(employees)
    .innerJoin(
      employeeHotels,
      and(eq(employeeHotels.employeeId, employees.id), eq(employeeHotels.propertyId, hotel.id)),
    )
    .where(
      and(eq(employees.id, input.employeeId), eq(employees.organizationId, access.organizationId)),
    )
    .for('update', { of: employees })
  if (!person) throw employeeNotFound()
  if (person.id === (await ownEmployeeId(tx, access))) throw ownAttendance()
  // A month already approved or paid can't change under payroll: the next run makes up for it.
  const month = input.date.slice(0, 7)
  const [settled] = await tx
    .select({ id: payrollRuns.id })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.organizationId, access.organizationId),
        eq(payrollRuns.entityId, person.entityId),
        eq(payrollRuns.month, month),
        inArray(payrollRuns.status, ['approved', 'paid']),
      ),
    )
    .limit(1)
  if (settled) {
    throw payrollClosed(monthLabel(month, false), monthLabel(addMonths(month, 1), false))
  }
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const days = await workDays(tx, scope, hotel.timeZone, input.date, input.date)
  const before: WorkDay | undefined = days.get(person.id)?.get(input.date)
  const clockIn = input.clockIn ? instantAt(input.date, input.clockIn, hotel.timeZone) : null
  // A clock-out at or before the clock-in is the next morning (a night shift).
  const outDate =
    input.clockOut && input.clockOut <= input.clockIn ? addDays(input.date, 1) : input.date
  const clockOut = input.clockOut ? instantAt(outDate, input.clockOut, hotel.timeZone) : null
  const [made] = await tx
    .insert(attendanceCorrections)
    .values({
      ...scope,
      employeeId: person.id,
      date: input.date,
      clockIn,
      clockOut,
      reason: input.reason,
      correctedByMemberId: access.memberId,
      correctedByName: access.userName,
      ...(options.at ? { createdAt: options.at } : {}),
    })
    .returning({ id: attendanceCorrections.id })
  const time = (at: Date | null | undefined) => (at ? wallClock(at, hotel.timeZone) : null)
  await recordAudit(tx, access, {
    action: 'attendance.corrected',
    entityType: 'employee',
    entityId: person.id,
    propertyId: hotel.id,
    businessDate: options.businessDate ?? hotel.businessDate,
    reason: input.reason,
    before: { clockIn: time(before?.clockIn), clockOut: time(before?.clockOut) },
    after: {
      exception: 'attendance_corrected',
      liveProperty: hotel.live,
      correctionId: made?.id ?? null,
      employeeName: person.fullName,
      date: input.date,
      dateWords: formatRateDate(input.date, false),
      clockIn: time(clockIn),
      clockOut: time(clockOut),
      wasClockIn: time(before?.clockIn),
      wasClockOut: time(before?.clockOut),
    },
    ...(options.at ? { at: options.at } : {}),
  })
}
