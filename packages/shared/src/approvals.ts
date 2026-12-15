// Approvals (spec: docs/specs/stage-1-approvals.md, decision 0027): one member's yes to one exact
// over-limit action by another member, at one hotel, confirmed with the approver's PIN. Kinds are
// registered in code: brick 5's over-limit discount on a new reservation; brick 6's penalty waiver
// and over-limit discount on a changed stay; brick 9's cash difference on a cashier shift; brick
// 10's refund over the limit, a void or correction without the right, and a transfer confirmation;
// brick 12's settlement to the city ledger over a corporate account's credit limit; brick 13b's
// Pay later (a check-in, walk-in or in-house change with an amount not covered).
import { z } from 'zod'
import { formatMoney } from './money.ts'
import { formatPercent } from './reservations.ts'

export const APPROVAL_KINDS = [
  'stay_discount',
  'penalty_waiver',
  'modify_discount',
  'cash_variance',
  'refund',
  'posting_void',
  'transfer_confirmation',
  'credit_limit',
  'pay_later',
  // Stage 3 brick 4: a POS item voided after it was sent, or comped.
  'pos_void',
  'pos_comp',
  // Stage 5 brick 1: a manual journal or a reversal, approved from the inbox by finance or the
  // owner who didn't draft it; posted by the approval.
  'manual_journal',
  // Stage 5 brick 3: a credit note against a stay invoice, approved from the inbox by finance or
  // the owner who didn't draft it; numbered and frozen by the approval.
  'credit_note',
  // Stage 5 brick 6: a supplier bill over its enterer's bill.approve limit, approved from the inbox
  // by someone whose limit covers it, never the enterer; posted to the ledger by the approval.
  'bill',
  // Stage 5 brick 9: a stock count whose difference is above the hotel's count approval limit,
  // approved from the inbox by a GM or finance who didn't count it; posted by the approval.
  'stock_count',
  // Stage 5 brick 10: a purchase order above its raiser's purchase_order.approve limit, approved
  // from the inbox by someone at the hotel whose limit covers it, never the raiser.
  'purchase_order',
  // Stage 5 brick 13: a company's monthly payroll run, approved from the inbox by finance or the
  // owner who didn't prepare or last change it; the approval locks it and posts its journal.
  'payroll_run',
] as const
export type ApprovalKind = (typeof APPROVAL_KINDS)[number]
export const approvalKindSchema = z.enum(APPROVAL_KINDS)

export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'declined',
  'cancelled',
  'expired',
] as const
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number]
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES)

// pin_here: the approver typed their PIN on the requester's screen (a registered hotel device);
// inbox: the approver answered from their own session; pin_offline: a POS tablet checked the PIN
// against its saved verifiers while offline and the server checked the approver again at sync.
export const APPROVAL_METHODS = ['pin_here', 'inbox', 'pin_offline'] as const
export type ApprovalMethod = (typeof APPROVAL_METHODS)[number]
export const approvalMethodSchema = z.enum(APPROVAL_METHODS)

// 30 minutes to answer, then 30 minutes to use, and never past the business date (owner, 27 Nov).
export const APPROVAL_MINUTES = 30

// Waiting: asked of you. Asked by you. Done: answered by you, expired or cancelled.
export const APPROVAL_VIEWS = ['waiting', 'asked', 'done'] as const
export type ApprovalListView = (typeof APPROVAL_VIEWS)[number]

export const CANCEL_REASONS = ['booking_changed', 'discarded', 'by_requester'] as const
export type CancelReason = (typeof CANCEL_REASONS)[number]
export const CANCEL_REASON_LABELS: Record<CancelReason, string> = {
  booking_changed: 'Booking changed',
  discarded: 'Discarded',
  by_requester: 'Cancelled by requester',
}

export const APPROVAL_KIND_LABELS: Record<ApprovalKind, string> = {
  stay_discount: 'Over limit',
  modify_discount: 'Over limit',
  penalty_waiver: 'Waiver',
  cash_variance: 'Cash difference',
  refund: 'Refund',
  posting_void: 'Void',
  transfer_confirmation: 'Transfer',
  credit_limit: 'Credit limit',
  pay_later: 'Pay later',
  pos_void: 'POS void',
  pos_comp: 'Comp',
  manual_journal: 'Journal',
  credit_note: 'Credit note',
  bill: 'Bill',
  stock_count: 'Stock count',
  purchase_order: 'Purchase order',
  payroll_run: 'Payroll',
}

export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  pending: 'Waiting',
  approved: 'Approved',
  declined: 'Declined',
  cancelled: 'Cancelled',
  expired: 'Expired',
}

// "Tunde Bello" → "Tunde"
export function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

// "14:05" in the hotel's time zone.
export function clockAt(at: string | Date, timeZone = 'Africa/Lagos'): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }).format(
    typeof at === 'string' ? new Date(at) : at,
  )
}

// The status a reader sees: open rows past their time or business date read as expired at once,
// whatever the expiry job has stored (spec: "Expiry").
export function effectiveStatus(
  row: { status: ApprovalStatus; expiresAt: Date | string; usedAt: Date | string | null },
  businessDate: { asked: string; now: string },
  now: Date = new Date(),
): ApprovalStatus {
  if (row.status !== 'pending' && row.status !== 'approved') return row.status
  if (row.usedAt) return row.status
  const expires = typeof row.expiresAt === 'string' ? new Date(row.expiresAt) : row.expiresAt
  if (expires.getTime() <= now.getTime() || businessDate.asked !== businessDate.now) {
    return 'expired'
  }
  return row.status
}

// "15% discount waiting for you"
export function approvalWhat(kind: ApprovalKind, value: string): string {
  if (kind === 'penalty_waiver') return 'Penalty waiver'
  const naira = formatMoney({ amount: value, currency: 'NGN' })
  if (kind === 'cash_variance') return `${naira} cash difference`
  if (kind === 'refund') return `${naira} refund`
  if (kind === 'posting_void') return `${naira} void`
  if (kind === 'transfer_confirmation') return `${naira} transfer to confirm`
  if (kind === 'credit_limit') return `${naira} over the credit limit`
  if (kind === 'pay_later') return `Pay later ${naira}`
  if (kind === 'pos_void') return `${naira} void after send`
  if (kind === 'pos_comp') return `${naira} comp`
  if (kind === 'manual_journal') return `${naira} journal`
  if (kind === 'credit_note') return `${naira} credit note`
  if (kind === 'bill') return `${naira} bill`
  if (kind === 'stock_count') return `${naira} stock count difference`
  if (kind === 'purchase_order') return `${naira} purchase order`
  if (kind === 'payroll_run') return `${naira} payroll`
  return `${formatPercent(value)}% discount`
}

// Wrong-PIN copy shared by the prompt and the inbox (spec: "UI copy").
export function wrongPinMessage(triesLeft: number): string {
  return `That PIN didn't match. ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left.`
}
