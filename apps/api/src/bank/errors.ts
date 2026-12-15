// Bank reconciliation errors in the spec's words ("Empty, error and edge cases"), each with a
// `data.code` from BANK_ERROR_CODES so the web app can react.
import { ORPCError } from '@orpc/server'
import {
  type BankErrorCode,
  bankDifferenceWords,
  formatMoney,
  importFirstWords,
  monthLabel,
  notOverWords,
  signEarlierWords,
} from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'
const make = (status: Status, code: BankErrorCode, message: string, data = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const BANK_ONLY =
  'Only finance, a group admin or the owner can reconcile bank accounts. Ask your finance team.'

export const noPermission = () => new ORPCError('FORBIDDEN', { message: BANK_ONLY })
export const personalSignIn = () =>
  make(
    'FORBIDDEN',
    'PIN_SESSION_NOT_ALLOWED',
    'Reconciling a bank account needs your own sign-in, not a PIN.',
  )
export const accountNotFound = () =>
  make('NOT_FOUND', 'BANK_ACCOUNT_NOT_FOUND', "We couldn't find that bank account")
export const companyAccess = (company: string) =>
  make(
    'FORBIDDEN',
    'COMPANY_ACCESS_REQUIRED',
    `This bank account belongs to ${company}. You need access to every hotel of ${company} to reconcile it.`,
  )
export const notMapped = (label: string) =>
  make('CONFLICT', 'BANK_NOT_MAPPED', `Map ${label} to a ledger account first.`)
export const FOREIGN_WORDS = 'Reconciliation is NGN only for now.'
export const foreignAccount = () => make('CONFLICT', 'BANK_FOREIGN', FOREIGN_WORDS)
export const noStatement = (month: string) =>
  make('CONFLICT', 'BANK_NO_STATEMENT', importFirstWords(month))
export const CLOSING_WORDS = "Type the statement's closing balance."
export const closingMissing = () => make('CONFLICT', 'BANK_CLOSING_MISSING', CLOSING_WORDS)
export const differenceLeft = (difference: string) =>
  make('CONFLICT', 'BANK_DIFFERENCE', bankDifferenceWords(difference), { difference })
export const linesWaitingWords = (n: number) =>
  `${n === 1 ? '1 statement line isn’t' : `${n} statement lines aren’t`} in Vento yet. Match ${n === 1 ? 'it' : 'them'} or post ${n === 1 ? 'it' : 'them'} as a bank charge.`
export const linesWaiting = (n: number) =>
  make('CONFLICT', 'BANK_LINES_WAITING', linesWaitingWords(n))
export const earlierMonth = (month: string) =>
  make('CONFLICT', 'BANK_EARLIER_MONTH', signEarlierWords(month), { month })
export const monthNotOver = (month: string) =>
  make('CONFLICT', 'BANK_MONTH_NOT_OVER', notOverWords(month))
export const monthSigned = (month?: string) =>
  make(
    'CONFLICT',
    'BANK_MONTH_SIGNED',
    month
      ? `${monthLabel(month)} is signed off. Its lines can't change.`
      : "A line here is in a month that is signed off. Its lines can't change.",
  )
export const alreadySigned = (month: string, by: string) =>
  make('CONFLICT', 'BANK_ALREADY_SIGNED', `${monthLabel(month)} was already signed by ${by}.`)
export const lineNotFound = () =>
  make('NOT_FOUND', 'LINE_NOT_FOUND', "We couldn't find that line of money out")
export const lineTaken = (by: string) =>
  make('CONFLICT', 'BANK_LINE_TAKEN', `This line was just matched or posted by ${by}.`)
export const recordNotFound = () =>
  make('NOT_FOUND', 'BANK_RECORD_NOT_FOUND', "We couldn't find that payment or top-up")
export const recordTaken = (by: string) =>
  make('CONFLICT', 'BANK_RECORD_TAKEN', `This was already matched to another line by ${by}.`)
export const amountsDiffer = (difference: string) =>
  make(
    'CONFLICT',
    'BANK_AMOUNTS_DIFFER',
    `Amounts differ by ${naira(difference)}. A line and a payment are matched only when they agree.`,
    { difference },
  )
export const wrongAccount = () =>
  make('BAD_REQUEST', 'BANK_WRONG_ACCOUNT', "That payment wasn't made from this line's account.")
export const outOfWindow = (days: number) =>
  make(
    'BAD_REQUEST',
    'OUT_OF_WINDOW_REASON_REQUIRED',
    `The line is ${days} ${days === 1 ? 'day' : 'days'} from the payment. Add a reason.`,
    { field: 'reason', days },
  )
export const lineLate = () =>
  make(
    'CONFLICT',
    'BANK_LINE_LATE',
    "This line is dated after the hotels' business date. Post it once that date is reached.",
  )
export const notLinked = () => make('CONFLICT', 'NOT_MATCHED', 'This line was already undone.')
export const needsOwnPin = () =>
  make('FORBIDDEN', 'NEEDS_PIN', 'Sign off needs your PIN. Set one from your account menu first.')
