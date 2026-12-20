// Leave errors in the spec's words ("Empty, error and edge cases"), each with a `data.code` from
// LEAVE_ERROR_CODES. Another group's ids and employees at hotels the member doesn't work at are "not
// found" alike, never revealing they exist.
import { ORPCError } from '@orpc/server'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const READ_ONLY = 'Leave is for HR, the GM and heads of department.'
export const ENTER_ONLY = 'Only HR, the GM and heads of department enter leave.'
export const APPROVE_ONLY = 'Only HR and the GM approve leave or change entitlements.'

export const noPermission = (message: string) => make('FORBIDDEN', 'FORBIDDEN', message)
export const personalSignIn = () =>
  make(
    'FORBIDDEN',
    'PERSONAL_SIGN_IN',
    'Sign in with your own email and password to work on leave.',
  )
export const leaveNotFound = () =>
  make('NOT_FOUND', 'LEAVE_NOT_FOUND', "We couldn't find that leave.")
export const employeeNotFound = () =>
  make('NOT_FOUND', 'EMPLOYEE_NOT_FOUND', "We couldn't find that employee.")
export const companyNotFound = () =>
  make('NOT_FOUND', 'COMPANY_NOT_FOUND', "We couldn't find that company.")
export const leaveChanged = () =>
  make(
    'CONFLICT',
    'LEAVE_CHANGED',
    'Someone changed this leave while you were looking. Reload to see it.',
  )
export const ownLeave = () =>
  make('FORBIDDEN', 'OWN_LEAVE', 'Your own leave is entered and approved by someone else.')
export const ownEntry = () =>
  make(
    'FORBIDDEN',
    'OWN_ENTRY',
    'You entered this leave, so someone else approves it. Ask HR or the GM.',
  )
export const notPending = (status: string) =>
  make('CONFLICT', 'LEAVE_DECIDED', `This leave is already ${status.toLowerCase()}.`)
export const overlaps = (name: string, span: string) =>
  make('CONFLICT', 'LEAVE_OVERLAPS', `${name} already has leave on ${span}.`)
export const notEmployed = (name: string) =>
  make('BAD_REQUEST', 'NOT_EMPLOYED', `${name} isn't employed on all of those days.`)
export const casualLeave = (name: string) =>
  make(
    'BAD_REQUEST',
    'CASUAL_LEAVE',
    `${name} is casual staff, paid by the day: leave isn't recorded for them.`,
  )
export const notEnoughLeft = (name: string, left: number, what: string, asked: number) =>
  make(
    'CONFLICT',
    'NOT_ENOUGH_LEFT',
    `${name} has ${left} ${left === 1 ? 'day' : 'days'} of ${what} left this year; this is ${asked}. Enter the rest as unpaid leave.`,
    { left },
  )
export const alreadyPaid = (month: string) =>
  make(
    'CONFLICT',
    'LEAVE_PAID',
    `${month}'s payroll already took this unpaid leave off pay, so it can't be cancelled. Add a one-off line on the next run instead.`,
  )
export const belowMinimum = (what: string, minimum: number) =>
  make(
    'BAD_REQUEST',
    'BELOW_MINIMUM',
    `The law's minimum for ${what} is ${minimum} days a year. Give at least that.`,
    { field: what },
  )
