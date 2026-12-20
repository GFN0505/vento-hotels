// Rosters and attendance (spec: docs/specs/stage-5-rosters.md, plan row 14 and ⚑ 11). Each hotel
// has three shifts (Morning, Afternoon, Night) with times and a grace in minutes; a roster plans one
// department's week (Monday to Sunday) and is drafted, then published; staff clock in and out on a
// registered device of the hotel with their clock-in PIN, offline too; attendance compares the
// clock times with the published roster. The API checks every rule again; these drive the forms,
// the words and the sums both sides share.
import { z } from 'zod'
import {
  addDays,
  type CalendarDate,
  calendarDateIn,
  calendarDateSchema,
  instantAt,
} from './dates.ts'
import { idSchema } from './ids.ts'
import { leaveTypeSchema } from './leave.ts'
import {
  LEDGER_DEPARTMENT_LABELS,
  type LedgerDepartment,
  ledgerDepartmentSchema,
} from './ledger.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'
import { pinProblem } from './pin.ts'
import { wallClock } from './room-checks.ts'

// --- Shifts and settings ------------------------------------------------------------------------

export const SHIFT_KINDS = ['morning', 'afternoon', 'night'] as const
export type ShiftKind = (typeof SHIFT_KINDS)[number]
export const shiftKindSchema = z.enum(SHIFT_KINDS)
export const SHIFT_LABELS: Record<ShiftKind, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  night: 'Night',
}
// One letter for the roster grid's legend.
export const SHIFT_LETTERS: Record<ShiftKind, string> = { morning: 'M', afternoon: 'A', night: 'N' }

export const DEFAULT_GRACE_MINUTES = 15
export const GRACE_MAX_MINUTES = 120

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
export const shiftClockSchema = z.string().regex(HHMM, 'Use a time like 07:00.')

export const shiftTimeSchema = z
  .object({ start: shiftClockSchema, end: shiftClockSchema })
  .refine((s) => s.start !== s.end, { message: 'Start and end must differ.', path: ['end'] })
export type ShiftTime = z.infer<typeof shiftTimeSchema>

export const shiftTimesSchema = z.object({
  morning: shiftTimeSchema,
  afternoon: shiftTimeSchema,
  night: shiftTimeSchema,
})
export type ShiftTimes = z.infer<typeof shiftTimesSchema>

export const DEFAULT_SHIFT_TIMES: ShiftTimes = {
  morning: { start: '07:00', end: '15:00' },
  afternoon: { start: '15:00', end: '23:00' },
  night: { start: '23:00', end: '07:00' },
}

// "07:00–15:00"
export const shiftSpan = (time: ShiftTime) => `${time.start}–${time.end}`
// "07–15" in the grid when both are on the hour, else "07:30–15:30".
export function shiftShort(time: ShiftTime): string {
  const short = (t: string) => (t.endsWith(':00') ? t.slice(0, 2) : t)
  return `${short(time.start)}–${short(time.end)}`
}

// A shift on a date as two instants in the hotel's time zone; one ending at or before its start
// (Night, 23:00–07:00) ends the next day.
export function shiftInstants(
  date: CalendarDate,
  time: ShiftTime,
  timeZone: string,
): { start: Date; end: Date } {
  const start = instantAt(date, time.start, timeZone)
  const endDate = time.end <= time.start ? addDays(date, 1) : date
  return { start, end: instantAt(endDate, time.end, timeZone) }
}

export const rosterSettingsInputSchema = z.object({ propertyId: idSchema })
export type RosterSettingsInput = z.infer<typeof rosterSettingsInputSchema>

export const rosterSettingsSchema = z.object({
  propertyId: idSchema,
  shifts: shiftTimesSchema,
  graceMinutes: z.number().int().min(0).max(GRACE_MAX_MINUTES),
  canEdit: z.boolean(),
})
export type RosterSettings = z.infer<typeof rosterSettingsSchema>

export const saveRosterSettingsSchema = z.object({
  propertyId: idSchema,
  shifts: shiftTimesSchema,
  graceMinutes: z.coerce
    .number('Enter minutes, like 15.')
    .int('Use whole minutes.')
    .min(0, 'Use 0 minutes or more.')
    .max(GRACE_MAX_MINUTES, `Use ${GRACE_MAX_MINUTES} minutes or fewer.`),
})
export type SaveRosterSettingsInput = z.input<typeof saveRosterSettingsSchema>

// --- Weeks --------------------------------------------------------------------------------------

// Weeks run Monday to Sunday.
export function weekStartOf(date: CalendarDate): CalendarDate {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return addDays(date, -((day + 6) % 7))
}

export const weekDates = (weekStart: CalendarDate): CalendarDate[] =>
  Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))

export const weekStartSchema = calendarDateSchema.refine(
  (date) => weekStartOf(date) === date,
  'Weeks start on a Monday.',
)

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
// "Mon 23"
export function dayLabel(date: CalendarDate): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return `${DAY_NAMES[day]} ${Number(date.slice(8))}`
}

// --- Rosters ------------------------------------------------------------------------------------

export const ROSTER_STATUSES = ['draft', 'published'] as const
export type RosterStatus = (typeof ROSTER_STATUSES)[number]
export const ROSTER_STATUS_LABELS: Record<RosterStatus, string> = {
  draft: 'Draft',
  published: 'Published',
}

export const rosterDepartmentSchema = ledgerDepartmentSchema
export const rosterDepartmentLabel = (d: LedgerDepartment) => LEDGER_DEPARTMENT_LABELS[d]

export const rosterInputSchema = z.object({
  propertyId: idSchema,
  department: rosterDepartmentSchema,
  weekStart: weekStartSchema,
})
export type RosterInput = z.infer<typeof rosterInputSchema>

export const rosterCellSchema = z.object({
  employeeId: idSchema,
  date: calendarDateSchema,
  shift: shiftKindSchema,
})
export type RosterCell = z.infer<typeof rosterCellSchema>

export const rosterViewSchema = z.object({
  propertyId: idSchema,
  department: rosterDepartmentSchema,
  weekStart: calendarDateSchema,
  dates: z.array(calendarDateSchema),
  roster: z
    .object({
      id: idSchema,
      status: z.enum(ROSTER_STATUSES),
      version: z.number().int(),
      publishedAt: z.string().nullable(),
      publishedByName: z.string().nullable(),
      // Saves after publishing (each audited as roster.changed_after_publish).
      changesAfterPublish: z.number().int(),
    })
    .nullable(),
  shifts: shiftTimesSchema,
  employees: z.array(
    z.object({
      id: idSchema,
      fullName: z.string(),
      staffNumber: z.string(),
      jobTitle: z.string(),
    }),
  ),
  cells: z.array(rosterCellSchema),
  // Brick 16: approved leave on the week's days, shown as On leave and never rostered.
  leave: z.array(
    z.object({ employeeId: idSchema, date: calendarDateSchema, type: leaveTypeSchema }),
  ),
  // Whether last week has a roster to copy from.
  lastWeekHasShifts: z.boolean(),
  canEdit: z.boolean(),
})
export type RosterView = z.infer<typeof rosterViewSchema>

export const ROSTER_MAX_CELLS = 7 * 300

export const saveRosterSchema = rosterInputSchema.extend({
  // The version saved over; null for a week with no roster yet.
  version: z.number().int().nullable(),
  cells: z.array(rosterCellSchema).max(ROSTER_MAX_CELLS),
})
export type SaveRosterInput = z.infer<typeof saveRosterSchema>

export const publishRosterSchema = z.object({ rosterId: idSchema, version: z.number().int() })
export type PublishRosterInput = z.infer<typeof publishRosterSchema>

// "Morning cover 3" per day: how many are on each shift each day.
export function rosterCoverOf(cells: readonly RosterCell[], dates: readonly CalendarDate[]) {
  return dates.map((date) => {
    const counts: Record<ShiftKind, number> = { morning: 0, afternoon: 0, night: 0 }
    for (const cell of cells) if (cell.date === date) counts[cell.shift] += 1
    return { date, ...counts }
  })
}

// --- Attendance ---------------------------------------------------------------------------------

export const ATTENDANCE_STATUSES = [
  'on_time',
  'late',
  'absent',
  'not_rostered',
  'due',
  // Brick 16: approved leave that day, never Absent.
  'on_leave',
] as const
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number]
export const ATTENDANCE_SHOW = ['late', 'absent', 'on_duty', 'not_rostered', 'on_leave'] as const
export type AttendanceShow = (typeof ATTENDANCE_SHOW)[number]

export const attendanceInputSchema = pageQuerySchema.extend({
  propertyId: idSchema,
  date: calendarDateSchema,
  show: z.enum(ATTENDANCE_SHOW).optional(),
})
export type AttendanceInput = z.input<typeof attendanceInputSchema>

export const attendanceRowSchema = z.object({
  employeeId: idSchema,
  fullName: z.string(),
  staffNumber: z.string(),
  department: rosterDepartmentSchema,
  shift: shiftKindSchema.nullable(),
  // "07:00–15:00", or null when not rostered.
  rostered: z.string().nullable(),
  clockIn: z.string().nullable(),
  clockOut: z.string().nullable(),
  status: z.enum(ATTENDANCE_STATUSES),
  // The approved leave's type when on leave.
  leaveType: leaveTypeSchema.nullable(),
  lateMinutes: z.number().int(),
  onDuty: z.boolean(),
  corrected: z.object({ byName: z.string(), reason: z.string(), at: z.string() }).nullable(),
  // The day's clock-in or out was made with no connection (PIN checked on the device), or reached
  // Vento over CLOCK_LATE_SYNC_MINUTES after it was made.
  offline: z.boolean(),
  syncedLate: z.boolean(),
  // HR or the GM, never on their own record.
  canCorrect: z.boolean(),
})
export type AttendanceRow = z.infer<typeof attendanceRowSchema>

export const attendanceSchema = pageSchema(attendanceRowSchema).extend({
  date: calendarDateSchema,
  timeZone: z.string(),
  graceMinutes: z.number().int(),
  summary: z.object({
    rostered: z.number().int(),
    clockedIn: z.number().int(),
    late: z.number().int(),
    absent: z.number().int(),
    onDuty: z.number().int(),
    notRostered: z.number().int(),
    onLeave: z.number().int(),
  }),
  canCorrect: z.boolean(),
})
export type Attendance = z.infer<typeof attendanceSchema>

export const ATTENDANCE_REASON_MIN = 3

const clockTimeField = z
  .string()
  .trim()
  .refine((value) => value === '' || HHMM.test(value), 'Use a time like 07:05, or leave it empty.')

export const correctAttendanceSchema = z
  .object({
    propertyId: idSchema,
    employeeId: idSchema,
    date: calendarDateSchema,
    // Wall-clock times at the hotel on the date; a clock-out at or before the clock-in is the next
    // day (a night shift). Empty: no clock-in or no clock-out.
    clockIn: clockTimeField,
    clockOut: clockTimeField,
    reason: z
      .string()
      .trim()
      .min(ATTENDANCE_REASON_MIN, 'Say why, in a few words.')
      .max(200, 'Keep the reason under 200 characters.'),
  })
  .refine((c) => c.clockIn !== '' || c.clockOut === '', {
    message: 'Add the clock-in time too.',
    path: ['clockIn'],
  })
export type CorrectAttendanceInput = z.input<typeof correctAttendanceSchema>

export type AttendanceDay = {
  status: AttendanceStatus
  lateMinutes: number
  onDuty: boolean
}

// An open clock-in counts as on duty for at most this long (a forgotten clock-out stops showing).
export const ON_DUTY_MAX_HOURS = 16

// One person's day: on time within the grace, late after it, absent once the grace has passed with
// no clock-in, due before then; clocked in without a shift is not rostered; a day of approved leave
// is on leave whatever else happened (brick 16).
export function attendanceDay(args: {
  rostered: { start: Date; end: Date } | null
  clockIn: Date | null
  clockOut: Date | null
  graceMinutes: number
  now: Date
  onLeave?: boolean
}): AttendanceDay {
  const { rostered, clockIn, clockOut, graceMinutes, now } = args
  const onDuty =
    clockIn !== null &&
    clockOut === null &&
    now.getTime() - clockIn.getTime() < ON_DUTY_MAX_HOURS * 3_600_000
  if (args.onLeave) return { status: 'on_leave', lateMinutes: 0, onDuty }
  if (!rostered) return { status: clockIn ? 'not_rostered' : 'absent', lateMinutes: 0, onDuty }
  const graceEnd = rostered.start.getTime() + graceMinutes * 60_000
  if (!clockIn) {
    return { status: now.getTime() < graceEnd ? 'due' : 'absent', lateMinutes: 0, onDuty }
  }
  const late = Math.floor((clockIn.getTime() - rostered.start.getTime()) / 60_000)
  if (clockIn.getTime() > graceEnd) return { status: 'late', lateMinutes: late, onDuty }
  return { status: 'on_time', lateMinutes: 0, onDuty }
}

// The day a clock-in belongs to: the night shift of the day before while it is still on (a late
// arrival after midnight), else its own calendar date at the hotel.
export function workDateOf(
  at: Date,
  timeZone: string,
  shiftDayBefore: { start: Date; end: Date } | null,
): CalendarDate {
  const date = calendarDateIn(timeZone, at)
  if (
    shiftDayBefore &&
    at.getTime() < shiftDayBefore.end.getTime() &&
    at.getTime() >= shiftDayBefore.start.getTime() - 2 * 3_600_000 &&
    calendarDateIn(timeZone, shiftDayBefore.start) !== date
  ) {
    return addDays(date, -1)
  }
  return date
}

// Clock-ins and outs in time order, paired: an out closes the open in; a second in while one is
// open is kept as the same visit (the first time stands); an out with nothing open stands alone.
export function pairPunches(
  punches: readonly { kind: 'in' | 'out'; at: Date }[],
): { in: Date | null; out: Date | null }[] {
  const sorted = [...punches].sort((a, b) => a.at.getTime() - b.at.getTime())
  const pairs: { in: Date | null; out: Date | null }[] = []
  let open: { in: Date | null; out: Date | null } | null = null
  for (const punch of sorted) {
    if (punch.kind === 'in') {
      if (!open) {
        open = { in: punch.at, out: null }
        pairs.push(open)
      }
    } else if (open) {
      open.out = punch.at
      open = null
    } else {
      pairs.push({ in: null, out: punch.at })
    }
  }
  return pairs
}

export const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = {
  on_time: 'On time',
  late: 'Late',
  absent: 'Absent',
  not_rostered: 'Not rostered',
  due: 'Not in yet',
  on_leave: 'On leave',
}

// "22 min late", "On time", "Absent".
export function attendanceWords(row: Pick<AttendanceRow, 'status' | 'lateMinutes'>): string {
  if (row.status === 'late') return `${row.lateMinutes} min late`
  return ATTENDANCE_LABELS[row.status]
}

// --- Clock-in PINs and the clock-in screen ------------------------------------------------------

export const clockPinSchema = z.string().superRefine((pin, ctx) => {
  const problem = pinProblem(pin)
  if (problem) ctx.addIssue({ code: 'custom', message: problem })
})

export const employeeRefSchema = z.object({ employeeId: idSchema })
export const setClockPinSchema = z.object({ employeeId: idSchema, pin: clockPinSchema })
export type SetClockPinInput = z.infer<typeof setClockPinSchema>

export const clockPinStatusSchema = z.object({
  set: z.boolean(),
  // Five wrong tries lock it for 15 minutes; three lockouts need HR to set a new one.
  locked: z.boolean(),
  needsReset: z.boolean(),
  setAt: z.string().nullable(),
  setByName: z.string().nullable(),
  canSet: z.boolean(),
})
export type ClockPinStatus = z.infer<typeof clockPinStatusSchema>

export const CLOCK_KINDS = ['in', 'out'] as const
export type ClockKind = (typeof CLOCK_KINDS)[number]

export const clockPersonSchema = z.object({
  id: idSchema,
  fullName: z.string(),
  department: rosterDepartmentSchema,
  // Today's shift at the hotel from the published roster, "07:00–15:00".
  shiftToday: z.object({ kind: shiftKindSchema, span: z.string() }).nullable(),
  // The last clock-in or out in the past day, so the screen suggests the other one.
  last: z.object({ kind: z.enum(CLOCK_KINDS), at: z.string() }).nullable(),
  // For checking the PIN on this device with no connection: the salt and a hash of the key, never
  // the PIN or the key (as POS approvals do).
  offlineSalt: z.string(),
  verifier: z.string(),
  locked: z.boolean(),
})
export type ClockPerson = z.infer<typeof clockPersonSchema>

export const clockScreenSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ready'),
    hotel: z.string(),
    device: z.string(),
    timeZone: z.string(),
    people: z.array(clockPersonSchema),
  }),
  z.object({ status: z.literal('unregistered') }),
  z.object({ status: z.literal('revoked') }),
  z.object({ status: z.literal('off') }),
  z.object({ status: z.literal('kitchen_display'), device: z.string() }),
])
export type ClockScreen = z.infer<typeof clockScreenSchema>

export const checkClockPinSchema = z.object({
  employeeId: idSchema,
  pin: z.string().regex(/^\d{4}$/, 'Use 4 digits'),
})
export type CheckClockPinInput = z.infer<typeof checkClockPinSchema>

// Online the PIN itself travels and Vento checks it under the lockout; a clock time made with no
// connection carries instead the device's proof of the PIN for that clock time (offline-pin.ts),
// accepted only while the PIN isn't locked (decision 0042). The PIN is never stored on the device.
export const clockPunchSchema = z
  .object({
    employeeId: idSchema,
    kind: z.enum(CLOCK_KINDS),
    // The device's time when the button was pressed.
    occurredAt: z.iso.datetime({ offset: true }),
    idempotencyKey: idSchema,
    offline: z.boolean(),
    pin: z
      .string()
      .regex(/^\d{4}$/, 'Use 4 digits')
      .optional(),
    // HMAC-SHA256 of clockBinding(...) with the employee's offline key, made on the device.
    proof: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .refine((p) => (p.offline ? Boolean(p.proof) : Boolean(p.pin)), {
    message: 'A clock time needs the PIN, or the proof made offline.',
    path: ['pin'],
  })
export type ClockPunchInput = z.infer<typeof clockPunchSchema>

export const clockPunchResultSchema = z.object({
  employeeName: z.string(),
  kind: z.enum(CLOCK_KINDS),
  at: z.string(),
  // The device's time was in the future or over 7 days old, so Vento's was used.
  timeReplaced: z.boolean(),
})
export type ClockPunchResult = z.infer<typeof clockPunchResultSchema>

// What the PIN proves: this person, this clock-in or out, at this time, once.
export const clockBinding = (
  p: Pick<ClockPunchInput, 'employeeId' | 'kind' | 'occurredAt' | 'idempotencyKey'>,
) => `clock:${p.employeeId}:${p.kind}:${p.occurredAt}:${p.idempotencyKey}`

// "Grace Akpan clocked in at 06:54"
export function clockedWords(name: string, kind: ClockKind, at: Date, timeZone: string): string {
  return `${name} clocked ${kind} at ${wallClock(at, timeZone)}`
}

// A clock time older than this is refused (HR corrects the day); one ahead of Vento is replaced.
export const CLOCK_MAX_AGE_HOURS = 24
// Sent this long after it was made: "Synced late" on Attendance.
export const CLOCK_LATE_SYNC_MINUTES = 10

export const CLOCK_SAVED_OFFLINE = "Saved on this device · sends when it's back online"

// --- Days worked (brick 15) -----------------------------------------------------------------------

export const daysWorkedLabel = (days: number) => `${days} ${days === 1 ? 'day' : 'days'} worked`
