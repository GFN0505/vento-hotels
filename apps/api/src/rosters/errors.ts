// Roster and attendance errors in the spec's words ("Empty, error and edge cases"), each with a
// `data.code` from ROSTER_ERROR_CODES. Another group's ids and records at hotels the member doesn't
// work at are "not found" alike, never revealing they exist.
import { ORPCError } from '@orpc/server'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND' | 'UNAUTHORIZED'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const READ_ONLY = 'Rosters and attendance are for HR, the GM and heads of department.'
export const ROSTER_ONLY = 'Only HR, the GM and heads of department draft and publish rosters.'
export const CORRECT_ONLY = 'Only HR and the GM correct attendance or change shift times.'
export const PIN_ONLY = 'Only HR and the owner set clock-in PINs.'

export const noPermission = (message: string) => make('FORBIDDEN', 'FORBIDDEN', message)
export const personalSignIn = () =>
  make(
    'FORBIDDEN',
    'PERSONAL_SIGN_IN',
    'Sign in with your own email and password to work on rosters and attendance.',
  )
export const rosterNotFound = () =>
  make('NOT_FOUND', 'ROSTER_NOT_FOUND', "We couldn't find that roster.")
export const rosterChanged = () =>
  make(
    'CONFLICT',
    'ROSTER_CHANGED',
    'Someone changed this roster while you were editing. Reload to see their changes.',
  )
export const rosterEmployee = () =>
  make(
    'BAD_REQUEST',
    'ROSTER_EMPLOYEE',
    'Someone on this roster no longer works in this department here. Reload the roster.',
  )
export const rosterNotEmpty = () =>
  make(
    'CONFLICT',
    'ROSTER_NOT_EMPTY',
    'This week already has shifts. Clear them to copy last week.',
  )
export const nothingToCopy = () =>
  make('BAD_REQUEST', 'NOTHING_TO_COPY', 'Last week has no shifts to copy.')
export const employeeNotFound = () =>
  make('NOT_FOUND', 'EMPLOYEE_NOT_FOUND', "We couldn't find that employee.")
export const ownAttendance = () =>
  make('FORBIDDEN', 'OWN_ATTENDANCE', "You can't correct your own attendance. Ask HR or the GM.")
export const notAClockDevice = (why: string) => make('FORBIDDEN', 'NOT_A_CLOCK_DEVICE', why)
export const clockPinNotSet = (name: string) =>
  make('BAD_REQUEST', 'CLOCK_PIN_NOT_SET', `${name} has no clock-in PIN yet. Ask HR to set one.`)
export const wrongPin = (triesLeft: number) =>
  make(
    'UNAUTHORIZED',
    'WRONG_PIN',
    triesLeft === 1 ? 'Wrong PIN. 1 try left.' : `Wrong PIN. ${triesLeft} tries left.`,
    { triesLeft },
  )
export const pinLocked = (lockedUntil: string) =>
  make('FORBIDDEN', 'PIN_LOCKED', 'Too many wrong PINs. Try again in 15 minutes.', { lockedUntil })
export const pinNeedsReset = () =>
  make('FORBIDDEN', 'PIN_NEEDS_RESET', 'This clock-in PIN is locked. Ask HR to set a new one.')
export const keyUsed = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This clock-in was already sent.')
export const proofRefused = () =>
  make('UNAUTHORIZED', 'WRONG_PIN', "This clock time's PIN didn't match. Clock in again.")
export const clockTimeTooOld = () =>
  make(
    'BAD_REQUEST',
    'CLOCK_TIME_TOO_OLD',
    'This clock time is over 24 hours old. Ask HR to correct the day.',
  )
// The month's pay is settled: the difference goes into the next run instead.
export const payrollClosed = (month: string, next: string) =>
  make('CONFLICT', 'PAYROLL_CLOSED', `${month}'s payroll is approved; correct it in ${next}'s run.`)
// Brick 16: approved leave blocks rostering on its days.
export const onLeave = (name: string, day: string) =>
  make(
    'BAD_REQUEST',
    'ON_LEAVE',
    `${name} is on leave on ${day}. Leave the day off, or cancel the leave first.`,
  )
