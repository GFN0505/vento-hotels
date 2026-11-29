// Matching errors in the spec's words ("Empty, error and edge cases", "UI copy"), each with a
// `data.code` from MATCHING_ERROR_CODES so the web app can react.
import { ORPCError } from '@orpc/server'
import { formatMoney } from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'
const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const money = (amount: string, currency = 'NGN') =>
  formatMoney({ amount, currency: currency as 'NGN' })

export const READ_ONLY = 'Only a GM, finance or the owner can see payment matching.'
export const MATCH_ONLY = 'Only a GM, finance or the owner can match payments. Ask your GM.'

export const noPermission = (message: string) => new ORPCError('FORBIDDEN', { message })

export const personalOnly = () =>
  make(
    'FORBIDDEN',
    'PIN_SESSION_NOT_ALLOWED',
    'Importing a statement needs your own sign-in, not a PIN.',
  )
export const settingsPersonalOnly = () =>
  make(
    'FORBIDDEN',
    'PIN_SESSION_NOT_ALLOWED',
    'Changing matching needs your own sign-in, not a PIN.',
  )

export const lineNotFound = () =>
  make('NOT_FOUND', 'LINE_NOT_FOUND', "We couldn't find that bank or terminal line")
export const paymentNotFound = () =>
  make('NOT_FOUND', 'PAYMENT_NOT_FOUND', "We couldn't find that payment")
export const matchNotFound = () => make('NOT_FOUND', 'NOT_MATCHED', "We couldn't find that match")

export const lineTaken = (by: string | null, guest: string | null) =>
  make(
    'CONFLICT',
    'LINE_ALREADY_MATCHED',
    by && guest
      ? `This line was just matched by ${by} to ${possessive(guest)} payment.`
      : by
        ? `This line was just set aside by ${by}.`
        : 'This line was just matched or set aside. Pick another.',
  )
export const paymentTaken = (by: string) =>
  make('CONFLICT', 'PAYMENT_ALREADY_MATCHED', `This payment was just matched by ${by}.`)
export const paymentVoided = (at: string) =>
  make('CONFLICT', 'PAYMENT_VOIDED', `This payment was voided at ${at}. Pick another.`)
export const paymentMatched = () =>
  make(
    'CONFLICT',
    'PAYMENT_MATCHED',
    'This transfer is matched to a bank line. Ask finance or your GM to unmatch it first.',
  )
export const selfMatch = (method: string) =>
  make(
    'FORBIDDEN',
    'SELF_MATCH',
    `You took this ${method === 'pos_terminal' ? 'card payment' : 'transfer'}. Ask another manager to match it.`,
  )
export const amountsDiffer = (difference: string, currency: string) =>
  make(
    'CONFLICT',
    'AMOUNTS_DIFFER',
    `Amounts differ by ${money(difference, currency)}. Lines and payments are matched only when they agree.`,
    { difference },
  )
export const wrongAccount = () =>
  make(
    'BAD_REQUEST',
    'WRONG_ACCOUNT',
    "This line isn't on the account or terminals the payment was taken on.",
  )
export const tooManyLines = () => make('BAD_REQUEST', 'TOO_MANY_LINES', 'Pick up to 3 lines.')
export const outOfWindow = (days: number) =>
  make(
    'BAD_REQUEST',
    'OUT_OF_WINDOW_REASON_REQUIRED',
    `Line is ${days} ${days === 1 ? 'day' : 'days'} from the payment. Add a reason.`,
    { field: 'reason', days },
  )
export const reasonRequired = () =>
  make('BAD_REQUEST', 'REASON_REQUIRED', 'Add a reason.', { field: 'reason' })
export const undoExpired = () =>
  make('CONFLICT', 'UNDO_EXPIRED', 'Undo has expired. Unmatch it with a reason instead.')
export const notYourMatch = () =>
  make('FORBIDDEN', 'UNDO_EXPIRED', 'Only the person who matched it can undo it.')
export const alreadyUnmatched = () =>
  make('CONFLICT', 'NOT_MATCHED', 'This match was already undone.')
export const settlementTaken = () =>
  make(
    'CONFLICT',
    'SETTLEMENT_TAKEN',
    "That terminal's day is already set aside against another line.",
  )
export const pickSettlement = () =>
  make('BAD_REQUEST', 'REASON_REQUIRED', 'Pick the terminal and day it settles.', {
    field: 'settlement',
  })
export const notALine = () =>
  make('CONFLICT', 'LINE_ALREADY_MATCHED', 'This line is no longer waiting to be matched.')

export const possessive = (name: string) => (name.endsWith('s') ? `${name}'` : `${name}'s`)
