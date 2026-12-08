// Paystack's errors in the spec's words ("UI copy", "Empty, error and edge cases"), each with a
// `data.code` from PAYSTACK_ERROR_CODES.
import { ORPCError } from '@orpc/server'
import {
  clockAt,
  formatMoney,
  type PaymentRequestKind,
  type PaystackErrorCode,
} from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND' | 'SERVICE_UNAVAILABLE'

const make = (status: Status, code: PaystackErrorCode, message: string, data = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const notConnected = () =>
  make('CONFLICT', 'PAYSTACK_NOT_CONNECTED', "This hotel's company hasn't connected Paystack.")
export const alreadyConnected = (company: string) =>
  make('CONFLICT', 'PAYSTACK_ALREADY_CONNECTED', `${company} already has Paystack connected.`)
export const keyRejected = () =>
  make(
    'BAD_REQUEST',
    'PAYSTACK_KEY_REJECTED',
    "Paystack didn't accept this key. Copy it again from your Paystack dashboard.",
    { field: 'secretKey' },
  )
export const testKeyOnLive = (hotel: string) =>
  make(
    'BAD_REQUEST',
    'PAYSTACK_TEST_MODE_LIVE_HOTEL',
    `This is a test key. ${hotel} is live; connect the live key.`,
    { field: 'secretKey' },
  )
export const testModeLive = (company: string) =>
  make(
    'CONFLICT',
    'PAYSTACK_TEST_MODE_LIVE_HOTEL',
    `${company}'s Paystack is in test mode. Ask finance to connect the live key.`,
  )
export const unavailable = () =>
  make(
    'SERVICE_UNAVAILABLE',
    'PAYSTACK_UNAVAILABLE',
    "Paystack isn't answering. Take the transfer with its reference; your GM or the bank statement confirms it.",
  )
export const tooSmall = (minimum: string) =>
  make(
    'BAD_REQUEST',
    'PAYSTACK_AMOUNT_TOO_SMALL',
    `Enter at least ${naira(minimum)} for Paystack.`,
    {
      field: 'amount',
    },
  )
export const tooLarge = (amount: string) =>
  make(
    'BAD_REQUEST',
    'PAYSTACK_AMOUNT_TOO_LARGE',
    `Paystack can't take ${naira(amount)} in one payment. Split it into two payments.`,
    { field: 'amount' },
  )
// Stage 4 brick 2: a booking site checkout waits on the folio too.
const kindWords = (kind: PaymentRequestKind) =>
  kind === 'card' ? 'card payment' : kind === 'checkout' ? 'booking site payment' : 'transfer'

export const alreadyWaiting = (gross: string, kind: PaymentRequestKind, requestId: string) =>
  make(
    'CONFLICT',
    'REQUEST_ALREADY_WAITING',
    `A ${naira(gross)} ${kindWords(kind)} is already waiting on this folio.`,
    { requestId },
  )
export const notWaiting = () =>
  make('CONFLICT', 'REQUEST_NOT_WAITING', 'This Paystack payment is no longer waiting.')
export const requestNotFound = () =>
  make('NOT_FOUND', 'REQUEST_NOT_FOUND', "We couldn't find that Paystack payment.")
export const stillWaiting = (gross: string, kind: PaymentRequestKind) =>
  make(
    'CONFLICT',
    'REQUEST_WAITING',
    `A ${naira(gross)} Paystack ${kindWords(kind)} is still waiting. Wait for it or stop waiting.`,
  )
export const disconnectWaiting = (count: number, until: Date, tz: string) =>
  make(
    'CONFLICT',
    'REQUEST_WAITING',
    `${count} Paystack payment${count === 1 ? ' is' : 's are'} still waiting. Try again after ${clockAt(until, tz)}.`,
  )
export const noVoid = () =>
  make(
    'CONFLICT',
    'PAYSTACK_PAYMENT_NO_VOID',
    "Paystack payments can't be voided. Refund the guest instead.",
  )
export const outOfAccess = (company: string) =>
  make(
    'FORBIDDEN',
    'CONNECTION_OUT_OF_ACCESS',
    `${company} also owns hotels outside your access. Ask someone with access to all of them.`,
  )
export const checkTooSoon = () =>
  make('CONFLICT', 'CHECK_TOO_SOON', 'Checked a moment ago. Try again in a few seconds.')
