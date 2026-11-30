// Errors for night audit, with the spec's wording ("UI copy") and a `data.code` the web app can
// react to (NIGHT_AUDIT_ERROR_CODES in @vento/shared).
import { ORPCError } from '@orpc/server'
import { formatMoney, formatRateDate } from '@vento/shared'

const make = (
  status: 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND',
  code: string,
  message: string,
  data: Record<string, unknown> = {},
) => new ORPCError(status, { message, data: { code, ...data } })

// "25 Nov" / "25 Nov 2026"
export const shortDate = (date: string) => formatRateDate(date, false)
export const longDate = (date: string) => formatRateDate(date, true)
export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const READ_ONLY =
  'Only the night auditor, a GM or finance can open night audit. Ask your GM.'
export const RUN_ONLY = 'Only the night auditor, a GM or finance can run night audit.'
export const NO_SHOWS_ONLY = 'Only front desk or a manager can mark no-shows.'

export const noPermission = (message: string) => new ORPCError('FORBIDDEN', { message })

export const runNotFound = () =>
  new ORPCError('NOT_FOUND', { message: "We couldn't find that night audit" })
export const closeNotFound = () =>
  new ORPCError('NOT_FOUND', { message: "We couldn't find that day close" })

export const notOpen = (date: string) =>
  make('CONFLICT', 'NIGHT_AUDIT_NOT_OPEN', `Night audit for ${shortDate(date)} opens at 23:00.`)

export const wrongDate = (current: string) =>
  make(
    'CONFLICT',
    'NIGHT_AUDIT_WRONG_DATE',
    `The business date is now ${longDate(current)}. Reload night audit.`,
    { businessDate: current },
  )

export const blocked = (problems: readonly string[]) =>
  make(
    'CONFLICT',
    'NIGHT_AUDIT_BLOCKED',
    `Something changed: ${problems.join('; ')}. Decide it, then run.`,
    { problems },
  )

export const alreadyRunning = (date: string, by: string, device: string | null) =>
  make(
    'CONFLICT',
    'NIGHT_AUDIT_RUNNING',
    `Night audit for ${shortDate(date)} is already running (${by}${device ? `, ${device}` : ''}).`,
  )

export const alreadyClosed = (date: string, at: string, by: string) =>
  make('CONFLICT', 'NIGHT_AUDIT_ALREADY_CLOSED', `${longDate(date)} was closed at ${at} by ${by}.`)

export const notInterrupted = () =>
  make(
    'CONFLICT',
    'NIGHT_AUDIT_NOT_INTERRUPTED',
    "This night audit isn't stopped, so there's nothing to resume.",
  )

// The desk while a run posts (requireNotClosing): only while it is actively posting.
export const closing = (date: string) =>
  make(
    'CONFLICT',
    'NIGHT_AUDIT_CLOSING',
    `Night audit is closing ${shortDate(date)}. Check-ins and check-outs open again in a moment.`,
  )

// A run that stopped: the desk carries on; a night auditor, GM or finance resumes it.
export const stopped = () =>
  make(
    'CONFLICT',
    'NIGHT_AUDIT_STOPPED',
    'Night audit stopped. Ask a night auditor, GM or finance to resume it.',
  )

export const runChanged = () =>
  make('CONFLICT', 'NIGHT_AUDIT_CHANGED', 'This night audit changed meanwhile. Reload it.')

export const notBalanced = (words: string) =>
  make(
    'CONFLICT',
    'DAY_CLOSE_NOT_BALANCED',
    `The day's figures don't reconcile (${words}). Business date not moved. Finance has been told.`,
  )

export const idempotencyConflict = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This request was already used for something else.')
