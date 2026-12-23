// What the folio page can open, and the reasons an action waits for the connection.
import type { PostingView } from '@vento/shared'

export type Open =
  | { kind: 'post' }
  | { kind: 'take' }
  // From a payment's row (a Paystack payment, fix brief D55): that payment is the one returned.
  | { kind: 'refund'; paymentId?: string }
  | { kind: 'add_b' }
  | { kind: 'audit' }
  | { kind: 'check_out' }
  | { kind: 'void'; posting: PostingView }
  | { kind: 'move'; postings: PostingView[] }
  | { kind: 'confirm'; posting: PostingView; mode: 'confirm' | 'ask' }
  | { kind: 'reverse' }
  | { kind: 'settle' }
  | null

export const POST_OFFLINE = 'Posting charges needs a connection.'
export const CHECK_OUT_OFFLINE = 'Check-out needs a connection to settle the final balance.'
export const PRINT_OFFLINE = "Print available when you're back online."
