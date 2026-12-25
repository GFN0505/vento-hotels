// Errors for folios, payments, deposits and check-out, in the spec's words ("UI copy", "Empty, error
// and edge cases"), each with a `data.code` the web app can react to (FOLIO_ERROR_CODES).
import { ORPCError } from '@orpc/server'
import { clockAt, FX_SYMBOLS, type FxCurrency, formatMoney, formatRateDate } from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const POST_ONLY = 'Only front desk, cashiers and managers can post to a folio. Ask your GM.'
export const TAKE_ONLY = 'Only front desk, cashiers and managers can take payments. Ask your GM.'
export const READ_ONLY = "You don't have access to folios. Ask your GM."
export const CHECK_OUT_ONLY =
  'Only front desk, GMs and the owner can check guests out. Ask your GM.'
export const REVERSE_ONLY = 'Only a GM or the owner can reverse a check-out.'
export const FORFEIT_ONLY = 'Only a GM, finance or the owner can forfeit a deposit.'
export const CONFIRM_ONLY = 'Only a GM, finance or the owner can confirm a transfer was received.'
export const REFUND_ONLY = "You can't give refunds. A manager can approve one here."
export const MARKET_ONLY = 'Only finance or the owner can enter a market rate.'

export const noPermission = (message: string) => new ORPCError('FORBIDDEN', { message })

export const folioNotFound = () =>
  make('NOT_FOUND', 'FOLIO_NOT_FOUND', "We couldn't find that folio")
export const postingNotFound = () =>
  make('NOT_FOUND', 'FOLIO_NOT_FOUND', "We couldn't find that charge")
export const paymentNotFound = () =>
  make('NOT_FOUND', 'FOLIO_NOT_FOUND', "We couldn't find that payment")

export const folioSettled = (letter: string, at: Date | null, tz: string) =>
  make(
    'CONFLICT',
    'FOLIO_SETTLED',
    at
      ? `Folio ${letter} was settled at ${clockAt(at, tz)}. Nothing was posted.`
      : `Folio ${letter} is settled. Nothing was posted.`,
  )

export const folioLimit = () =>
  make('CONFLICT', 'FOLIO_LIMIT', 'This stay already has Folio B. A stay has two folios at most.')

export const roomChargesReasonRequired = () =>
  make(
    'BAD_REQUEST',
    'ROOM_CHARGES_REASON_REQUIRED',
    'Say why this room can no longer take room charges.',
    { field: 'reason' },
  )

export const routingReasonRequired = () =>
  make(
    'BAD_REQUEST',
    'ROUTING_REASON_REQUIRED',
    'The guest is in house. Say why Folio B pays something else now.',
    { field: 'reason' },
  )

export const noFolioB = () =>
  make('BAD_REQUEST', 'FOLIO_NOT_FOUND', 'Add folio B first, with who pays it.')

export const stayNotOpen = (words: string) => make('CONFLICT', 'NOT_DUE_OUT', words)

export const noOpenShift = () => make('CONFLICT', 'NO_OPEN_SHIFT', 'Open a shift to take payments.')

export const shiftElsewhere = (number: number, hotel: string) =>
  make(
    'CONFLICT',
    'NO_OPEN_SHIFT',
    `Your shift ${number} is open at ${hotel}. Payments here need a shift here.`,
  )

export const shiftNotOpen = (number: number, at: Date | null, tz: string) =>
  make(
    'CONFLICT',
    'SHIFT_NOT_OPEN',
    at
      ? `Your shift ${number} was counted at ${clockAt(at, tz)}. Open a new shift to take payments.`
      : `Your shift ${number} isn't open. Open a new shift to take payments.`,
  )

export const shiftCountedRefund = (number: number, at: Date | null, tz: string) =>
  make(
    'CONFLICT',
    'SHIFT_NOT_OPEN',
    at
      ? `Shift ${number} was counted at ${clockAt(at, tz)}. Refund the guest instead.`
      : `Shift ${number} was counted. Refund the guest instead.`,
  )

export const alreadyReversed = (kind: string, by: string, at: Date, tz: string) =>
  make(
    'CONFLICT',
    'ALREADY_REVERSED',
    `This ${kind} was already ${kind === 'payment' ? 'voided' : 'voided or moved'} by ${by} at ${clockAt(at, tz)}.`,
  )

export const undoExpired = () =>
  make('CONFLICT', 'UNDO_EXPIRED', 'Undo has run out. Void the charge instead, with a reason.')

export const notYourPosting = () =>
  make('FORBIDDEN', 'NOT_YOUR_POSTING', 'Only the person who posted it can undo it.')

export const cantVoidRoomNight = () =>
  make(
    'BAD_REQUEST',
    'CANT_VOID_ROOM_NIGHT',
    "Room nights and penalties can't be voided here. Finance corrects a room night; a penalty is waived.",
  )

export const voidNeedsApproval = (correction: boolean) =>
  make(
    'FORBIDDEN',
    'VOID_NEEDS_APPROVAL',
    correction
      ? 'Correcting an earlier business date is for finance. A manager can approve it here.'
      : 'You can void only your own postings. A manager can approve it here.',
    { correction },
  )

export const referenceUsed = (
  reference: string,
  on: { number: string; amount: string; businessDate: string } | null,
) =>
  make(
    'CONFLICT',
    'REFERENCE_USED',
    on
      ? `Reference ${reference} was already recorded on ${on.number} (${naira(on.amount)}, ${formatRateDate(on.businessDate, false)}). Check the receipt.`
      : `Reference ${reference} was already recorded. Check the receipt.`,
    { field: 'reference' },
  )

// Round 2 N1: foreign cash over an amount due already paid: it would all be change.
export const nothingLeftToPay = () =>
  make(
    'CONFLICT',
    'NOTHING_LEFT_TO_PAY',
    'Nothing is left to pay on this folio. Remove this line, or keep the amount as credit.',
    { field: 'amount' },
  )

export const referenceInvalid = (message: string) =>
  make('BAD_REQUEST', 'REFERENCE_INVALID', message, { field: 'reference' })

// Bug report P3-10: naira cash handed over below what it pays on the folio.
export const tenderedBelow = (amount: string) =>
  make(
    'BAD_REQUEST',
    'TENDERED_BELOW_AMOUNT',
    `That's less than ${naira(amount)}. Enter what the guest handed over.`,
    { field: 'tendered' },
  )

export const terminalArchived = (label: string) =>
  make('CONFLICT', 'TERMINAL_ARCHIVED', `${label} was archived. Pick another terminal.`)

export const pickTerminal = () =>
  make('BAD_REQUEST', 'TERMINAL_ARCHIVED', 'Pick a terminal.', { field: 'posTerminalId' })

export const methodOff = (method: string) =>
  make('CONFLICT', 'METHOD_OFF', `${method} isn't switched on at this hotel.`)

export const fxRateMissing = (currency: FxCurrency) =>
  make(
    'CONFLICT',
    'FX_RATE_MISSING',
    `There's no ${currency === 'USD' ? 'US$' : FX_SYMBOLS[currency]} rate yet. Ask your GM to enter today's FX rates.`,
    { currency },
  )

export const marketReasonRequired = () =>
  make('BAD_REQUEST', 'MARKET_REASON_REQUIRED', 'Say why the market rate is used.', {
    field: 'marketReason',
  })

export const refundOverCredit = (credit: string) =>
  make('BAD_REQUEST', 'REFUND_OVER_CREDIT', `You can refund up to the ${naira(credit)} credit.`, {
    field: 'amount',
  })

// A refund tied to a payment is capped at what that payment brought in, less earlier refunds of it.
export const refundOverPayment = (paid: string, left: string) =>
  make(
    'BAD_REQUEST',
    'REFUND_OVER_PAYMENT',
    left === paid
      ? `That payment was ${naira(paid)}. Refund up to ${naira(left)}.`
      : `That payment was ${naira(paid)} and part was refunded already. Refund up to ${naira(left)}.`,
    { field: 'amount' },
  )

export const refundOverLimit = (
  value: string,
  limit: string | null,
  canAsk: boolean,
  today = '0.00',
) =>
  make(
    'FORBIDDEN',
    'REFUND_OVER_LIMIT',
    limit === null || limit === '0.00'
      ? `${naira(value)} needs a manager's approval. A manager can approve it here.`
      : today !== '0.00'
        ? `${naira(value)} with the ${naira(today)} you refunded today is over your ${naira(limit)} refund limit for the day. A manager can approve it here.`
        : `${naira(value)} is over your ${naira(limit)} refund limit. A manager can approve it here.`,
    { canAsk, limit, value, today },
  )

export const selfConfirm = () =>
  make('FORBIDDEN', 'SELF_CONFIRM', 'You took this transfer. Ask another manager to confirm it.')

// "Tunde Bello already confirmed this transfer at 07:42."
export const transferAlreadyConfirmed = (name: string, clock: string) =>
  make('CONFLICT', 'ALREADY_CONFIRMED', `${name} already confirmed this transfer at ${clock}.`)

export const notATransfer = () =>
  make('BAD_REQUEST', 'SELF_CONFIRM', 'Only a bank transfer taken at the desk is confirmed.')

export const transferNotConfirmed = (amount: string, ask: string | null, paymentIds: string[]) =>
  make(
    'CONFLICT',
    'TRANSFER_NOT_CONFIRMED',
    `${naira(amount)} transfer isn't confirmed in the bank yet. ${ask ? `Ask ${ask} to confirm it` : 'Ask a manager to confirm it'}, or take another payment.`,
    { paymentIds },
  )

export const balanceNotZero = (letter: string, balance: string) =>
  make(
    'CONFLICT',
    'BALANCE_NOT_ZERO',
    balance.startsWith('-')
      ? `Folio ${letter} has ${naira(balance.slice(1))} credit. Refund it${letter === 'A' ? ' or move it to Folio B' : ''}.`
      : `Folio ${letter} still has ${naira(balance)} to pay.`,
  )

export const reverseNotSameDay = () =>
  make(
    'CONFLICT',
    'REVERSE_NOT_SAME_DAY',
    'A check-out can be reversed only on the business date it was made.',
  )

export const selfReverse = (guest: string) =>
  make('FORBIDDEN', 'SELF_REVERSE', `You checked ${guest} out. Ask another manager to reverse it.`)

export const moveOtherStay = () =>
  make('BAD_REQUEST', 'MOVE_OTHER_STAY', "Postings move only between this stay's folios.")

export const payLaterReasonRequired = () =>
  make(
    'BAD_REQUEST',
    'PAY_LATER_REASON_REQUIRED',
    "Take a payment, or choose Pay later with the reason the guest isn't paying now.",
    { field: 'payLater' },
  )

export const wrongHotel = () =>
  make('BAD_REQUEST', 'WRONG_HOTEL', 'That belongs to another hotel. Pick one of this hotel’s.')

export const idempotencyConflict = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This was already saved.')

export const descriptionRequired = () =>
  make('BAD_REQUEST', 'REFERENCE_INVALID', 'Say what the charge is for.', { field: 'description' })

export const forfeitNotAllowed = () =>
  make('CONFLICT', 'NOT_DUE_OUT', 'Only a cancelled or no-show booking’s credit can be forfeited.')

export const nothingToForfeit = () =>
  make('CONFLICT', 'REFUND_OVER_CREDIT', 'There is no credit on this folio to forfeit.')

export const roomOccupied = (room: string, other: string, guest: string) =>
  make(
    'CONFLICT',
    'ROOM_OCCUPIED',
    `${other} is checked in to ${room} now. Check ${guest} in to another room instead.`,
  )

// Steps-to-cut 5 review: a late check-out below the hotel's rule needs a reason (it is a discount).
export const lateCheckOutBelowRule = (gross: string, rulePrice: string) =>
  make(
    'BAD_REQUEST',
    'LATE_CHECK_OUT_BELOW_RULE',
    `${naira(gross)} is below the hotel's late check-out price of ${naira(rulePrice)}. Say why, or charge ${naira(rulePrice)}.`,
    { fields: ['reason'], rulePrice },
  )
