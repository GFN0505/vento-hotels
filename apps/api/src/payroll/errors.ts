// Payroll run errors in the spec's words ("Empty, error and edge cases"), each with a `data.code`
// from PAYROLL_ERROR_CODES. Another group's runs and runs of a company out of the member's reach are
// "not found" alike, never revealing they exist.
import { ORPCError } from '@orpc/server'
import { monthLabel } from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })
const month = (m: string) => monthLabel(m, false)

export const READ_ONLY = 'Only HR, finance and the owner see payroll runs.'
export const PREPARE_ONLY = 'Only HR, finance and the owner prepare payroll runs.'
export const APPROVE_ONLY = 'Only finance and the owner approve payroll runs.'
export const PAY_ONLY = 'Only finance and the owner export payroll files and mark runs paid.'

export const noPermission = (message: string) => make('FORBIDDEN', 'FORBIDDEN', message)
export const personalSignIn = () =>
  make(
    'FORBIDDEN',
    'PERSONAL_SIGN_IN',
    'Sign in with your own email and password to work on payroll.',
  )
export const allHotelsNeeded = (company: string) =>
  make(
    'FORBIDDEN',
    'ALL_HOTELS_NEEDED',
    `Payroll for ${company} needs every one of its hotels. Ask someone who works at all of them.`,
  )
export const runNotFound = () =>
  make('NOT_FOUND', 'RUN_NOT_FOUND', "We couldn't find that payroll run.")
export const companyNotFound = () =>
  make('NOT_FOUND', 'RUN_NOT_FOUND', "We couldn't find that company.")
export const runChanged = () =>
  make(
    'CONFLICT',
    'RUN_CHANGED',
    'Someone changed this run while you were looking at it. Reload to see their changes.',
  )
export const runLocked = (status: string) =>
  make(
    'CONFLICT',
    'RUN_LOCKED',
    status === 'reviewed'
      ? 'This run is waiting for approval. It can change once it is sent back.'
      : 'This run is approved and never changes. Put corrections in next month’s run.',
  )
export const runExists = (m: string, runId: string | null) =>
  make('CONFLICT', 'RUN_EXISTS', `${month(m)} is already prepared.`, { runId })
export const monthAhead = (m: string) =>
  make('BAD_REQUEST', 'MONTH_AHEAD', `${month(m)} hasn't started yet.`, { field: 'month' })
export const monthLocked = (m: string) =>
  make('CONFLICT', 'MONTH_LOCKED', `${month(m)} is locked in the ledger.`)
export const noEmployees = (company: string, m: string) =>
  make('CONFLICT', 'NO_EMPLOYEES', `${company} has no salaried employees for ${month(m)}.`)
export const netBelowZero = (name: string) =>
  make('CONFLICT', 'NET_BELOW_ZERO', `Net pay for ${name} would be below zero.`)
export const rulesToVerify = (words: string) =>
  make('CONFLICT', 'RULES_TO_VERIFY', `Check the pay rules first: ${words}`)
export const ruleMissing = (words: string) =>
  make('CONFLICT', 'RULE_MISSING', `Add the pay rule first: ${words}.`)
export const selfApproval = () =>
  make('FORBIDDEN', 'SELF_APPROVAL', 'Someone else approves a run you prepared.')
export const noApprover = (company: string) =>
  make(
    'CONFLICT',
    'NO_APPROVER',
    `Nobody else can approve payroll for ${company} yet. Finance or the owner needs a PIN.`,
  )
export const paidBeforeApproval = () =>
  make('BAD_REQUEST', 'PAID_BEFORE_APPROVAL', "The paid date can't be before the approval.", {
    field: 'paidOn',
  })
export const employeeNotOnRun = () =>
  make('BAD_REQUEST', 'EMPLOYEE_NOT_ON_RUN', 'Pick someone on this run.', { field: 'employeeId' })
export const lineNotFound = () => make('NOT_FOUND', 'LINE_NOT_FOUND', "We couldn't find that line.")
export const nothingToPay = () =>
  make('CONFLICT', 'NOTHING_TO_PAY', 'Nobody on this run has bank details to pay.')
export const bankNotFound = () =>
  make('NOT_FOUND', 'BANK_NOT_FOUND', 'Pick one of the company’s bank accounts.', {
    field: 'bankAccountId',
  })
export const paidInFuture = () =>
  make('BAD_REQUEST', 'PAID_BEFORE_APPROVAL', "The paid date can't be in the future.", {
    field: 'paidOn',
  })
// Cumulative PAYE reads the company's earlier runs this tax year, so months are approved in order.
export const earlierMonthOpen = (m: string) =>
  make('CONFLICT', 'EARLIER_MONTH_OPEN', `Approve ${month(m)} first.`)
export const laterMonthApproved = (m: string) =>
  make(
    'CONFLICT',
    'LATER_MONTH_APPROVED',
    `${month(m)} is already approved. Put corrections in the next run.`,
  )
export const recalculateFirst = (why: string) =>
  make('CONFLICT', 'RECALCULATE_FIRST', `Recalculate first: ${why}`)
export const daysFromAttendance = () =>
  make(
    'CONFLICT',
    'DAYS_FROM_ATTENDANCE',
    'Days worked come from attendance here. Correct them on Attendance, then Recalculate.',
  )
export const daysNotNeeded = (name: string) =>
  make(
    'BAD_REQUEST',
    'DAYS_NOT_NEEDED',
    `${name} is salaried and doesn't share service charge, so their days aren't counted.`,
  )
export const daysTooMany = (name: string, month: string, days: number) =>
  make(
    'BAD_REQUEST',
    'DAYS_TOO_MANY',
    `${month} has ${days} days, so ${name} can't have worked more than ${days}.`,
  )
export const hotelNotFound = () =>
  make('NOT_FOUND', 'HOTEL_NOT_FOUND', "We couldn't find that hotel.")
