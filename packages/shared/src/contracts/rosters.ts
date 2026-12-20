// Rosters and attendance (spec: docs/specs/stage-5-rosters.md). Behind the Rosters & attendance
// switch (inside HR & payroll). Rosters, shift times, attendance and clock-in PINs are for signed-in
// members; the clock-in screen's procedures (`clock.*`) are public: the browser's registered device
// cookie and the employee's clock-in PIN are what let them in (plan ⚑ 11). No input carries an
// organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import {
  attendanceInputSchema,
  attendanceSchema,
  checkClockPinSchema,
  clockPinStatusSchema,
  clockPunchResultSchema,
  clockPunchSchema,
  clockScreenSchema,
  correctAttendanceSchema,
  employeeRefSchema,
  publishRosterSchema,
  rosterInputSchema,
  rosterSettingsInputSchema,
  rosterSettingsSchema,
  rosterViewSchema,
  saveRosterSchema,
  saveRosterSettingsSchema,
  setClockPinSchema,
} from '../rosters.ts'

// `data.code` on errors from these procedures.
export const ROSTER_ERROR_CODES = [
  'FEATURE_OFF',
  'FORBIDDEN',
  'PERSONAL_SIGN_IN',
  'ROSTER_NOT_FOUND',
  'ROSTER_CHANGED',
  'ROSTER_EMPLOYEE',
  'ROSTER_NOT_EMPTY',
  'NOTHING_TO_COPY',
  'EMPLOYEE_NOT_FOUND',
  'OWN_ATTENDANCE',
  'NOT_A_CLOCK_DEVICE',
  'CLOCK_PIN_NOT_SET',
  'WRONG_PIN',
  'PIN_LOCKED',
  'PIN_NEEDS_RESET',
  'IDEMPOTENCY_CONFLICT',
  'CLOCK_TIME_TOO_OLD',
  'PAYROLL_CLOSED',
  // Brick 16: approved leave blocks rostering on its days.
  'ON_LEAVE',
] as const
export type RosterErrorCode = (typeof ROSTER_ERROR_CODES)[number]

const ok = z.object({ ok: z.literal(true) })

export const rostersContract = {
  rosters: {
    settings: oc.input(rosterSettingsInputSchema).output(rosterSettingsSchema),
    saveSettings: oc.input(saveRosterSettingsSchema).output(rosterSettingsSchema),
    get: oc.input(rosterInputSchema).output(rosterViewSchema),
    save: oc.input(saveRosterSchema).output(rosterViewSchema),
    publish: oc.input(publishRosterSchema).output(rosterViewSchema),
    copyLastWeek: oc.input(rosterInputSchema).output(rosterViewSchema),
  },
  attendance: {
    day: oc.input(attendanceInputSchema).output(attendanceSchema),
    correct: oc.input(correctAttendanceSchema).output(ok),
  },
  clockPins: {
    get: oc.input(employeeRefSchema).output(clockPinStatusSchema),
    set: oc.input(setClockPinSchema).output(clockPinStatusSchema),
  },
  clock: {
    screen: oc.output(clockScreenSchema),
    checkPin: oc.input(checkClockPinSchema).output(ok),
    punch: oc.input(clockPunchSchema).output(clockPunchResultSchema),
  },
}
