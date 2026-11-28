// What brick 10's approvals are bound to (decision 0027): a hash the server computes from the exact
// action, the same when it is asked, given and used, so an approval for one refund, void or transfer
// can't be used for another.
import { createHash } from 'node:crypto'
import { toAmount } from '@vento/shared'

const hash = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export const refundBinding = (input: {
  folioId: string
  originalPaymentId: string | null
  amount: string
  method: 'cash' | 'bank_transfer'
  reason: string
  // Refunded today by the same person before this one: the approval covers the day's total.
  today: string
}) =>
  hash([
    'refund',
    input.folioId,
    input.originalPaymentId,
    toAmount(input.amount),
    input.method,
    input.reason.trim(),
    toAmount(input.today),
  ])

export const voidBinding = (input: { postingId: string; gross: string; reason: string }) =>
  hash(['posting_void', input.postingId, toAmount(input.gross), input.reason.trim()])

export const transferBinding = (input: { paymentId: string; amountNgn: string }) =>
  hash(['transfer_confirmation', input.paymentId, toAmount(input.amountNgn)])
