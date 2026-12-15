// Tax return errors in the spec's words ("Empty, error and edge cases"), each with a `data.code`
// from TAX_ERROR_CODES so the web app can react.
import { ORPCError } from '@orpc/server'
import {
  fileAfterWords,
  formatMoney,
  formatRateDate,
  manyAccountsWords,
  monthFirstDay,
  monthLabel,
  moreThanLeftWords,
  type TaxErrorCode,
} from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND' | 'PRECONDITION_FAILED'
const make = (status: Status, code: TaxErrorCode, message: string, data = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const READ_ONLY =
  'Only finance, a group admin or the owner can open the tax returns. Ask your finance team.'
export const REMIT_ONLY =
  'Only finance, a group admin or the owner can file tax returns and record their payments.'

export const noPermission = (message = READ_ONLY) => new ORPCError('FORBIDDEN', { message })
export const personalSignIn = () =>
  make('FORBIDDEN', 'PIN_SESSION_NOT_ALLOWED', 'Tax returns need your own sign-in, not a PIN.')
export const fromPayroll = () =>
  make(
    'CONFLICT',
    'TAX_FROM_PAYROLL',
    'This comes from an approved payroll run and never changes. Put corrections in next month’s run.',
  )
export const companyNotFound = () =>
  make('NOT_FOUND', 'COMPANY_NOT_FOUND', "We couldn't find that company")
export const companyAccess = (company: string) =>
  make(
    'FORBIDDEN',
    'COMPANY_ACCESS_REQUIRED',
    `${company}'s returns cover every ${company} hotel. You need access to all of them.`,
  )
export const monthNotOver = (month: string) =>
  make('CONFLICT', 'TAX_MONTH_NOT_OVER', fileAfterWords(month))
export const ruleToVerify = (words: string) => make('CONFLICT', 'TAX_RULE_TO_VERIFY', words)
export const notMapped = (words: string) => make('CONFLICT', 'TAX_NOT_MAPPED', words)
export const alreadyFiled = (by: string) =>
  make('CONFLICT', 'TAX_ALREADY_FILED', `This return was already filed by ${by}.`)
export const returnNotFound = () =>
  make('NOT_FOUND', 'TAX_RETURN_NOT_FOUND', "We couldn't find that return")
export const notFiled = () =>
  make('CONFLICT', 'TAX_NOT_FILED', 'Mark the return filed before recording a payment.')
export const hasPayments = () =>
  make(
    'CONFLICT',
    'TAX_HAS_PAYMENTS',
    'This return has a payment. Reverse the payment before you unfile it.',
  )
export const amountRequired = () =>
  make(
    'BAD_REQUEST',
    'TAX_AMOUNT_REQUIRED',
    'Enter the amount to pay from your old system for this month.',
    { field: 'amount' },
  )
export const aboveCap = (cap: string) =>
  make(
    'BAD_REQUEST',
    'TAX_AMOUNT_ABOVE_CAP',
    `That's more than the ${naira(cap)} left of the opening balance for this tax.`,
    { field: 'amount', cap },
  )
export const nothingToPay = () =>
  make('CONFLICT', 'TAX_NOTHING_TO_PAY', 'This return has nothing to pay.')
export const moreThanLeft = (left: string) =>
  make('BAD_REQUEST', 'TAX_MORE_THAN_LEFT', moreThanLeftWords(left), { field: 'amount', left })
export const paidBeforeMonth = (month: string) =>
  make(
    'BAD_REQUEST',
    'TAX_PAID_BEFORE_MONTH',
    `A payment for ${monthLabel(month)} can't be dated before ${formatRateDate(monthFirstDay(month), true)}.`,
    { field: 'paidOn' },
  )
export const manyAccounts = (label: string, accounts: string) =>
  make('PRECONDITION_FAILED', 'TAX_MANY_ACCOUNTS', manyAccountsWords(label, accounts))
export const NO_BANK_WORDS = 'Add a bank account in Settings › Companies first.'
export const noBank = () =>
  make('CONFLICT', 'TAX_NO_BANK', NO_BANK_WORDS, { field: 'bankAccountId' })
export const paymentNotFound = () =>
  make('NOT_FOUND', 'TAX_PAYMENT_NOT_FOUND', "We couldn't find that payment")
export const paymentMatched = () =>
  make('CONFLICT', 'TAX_PAYMENT_MATCHED', 'Unmatch it in Matching › Money out first.')
export const paymentReversed = () =>
  make('CONFLICT', 'TAX_PAYMENT_REVERSED', 'This payment was already reversed.')
export const ruleNotFound = () =>
  make('NOT_FOUND', 'TAX_RULE_NOT_FOUND', "We couldn't find that due date rule")
export const receiptFile = (message: string) =>
  make('BAD_REQUEST', 'TAX_RECEIPT_FILE', message, { field: 'receipt' })
export const receiptNotFound = () =>
  make('NOT_FOUND', 'TAX_RECEIPT_NOT_FOUND', 'This payment has no receipt file')
export const storageOff = () =>
  make(
    'PRECONDITION_FAILED',
    'STORAGE_OFF',
    "Receipt files aren't set up on this server yet. Ask Vento.",
  )
export const needsOwnPin = () =>
  make('FORBIDDEN', 'NEEDS_PIN', 'This needs your PIN. Set one from your account menu first.')
