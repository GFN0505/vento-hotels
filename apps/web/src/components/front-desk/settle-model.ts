// The check-out sheet's Settle step for a company folio (spec: "Settle to city ledger"): the credit
// line, the over-limit line, and what the primary button says and does. Pure, so it is tested
// without a browser. The preview comes from checkOut.prepare; the check that counts runs on the
// server inside the check-out.
import { type CreditCheck, dec, formatMoney, toAmount } from '@vento/shared'

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "Owes ₦4,420,000.00 · in house ₦0.00 · this stay ₦390,000.00 · ₦10,190,000.00 left of
// ₦15,000,000.00"
export function creditLine(check: CreditCheck): string {
  return [
    `Owes ${naira(check.owes)}`,
    `in house ${naira(check.inHouse)}`,
    `this stay ${naira(check.thisBill)}`,
    `${naira(dec(check.left).isNegative() ? '0.00' : check.left)} left of ${naira(check.limit)}`,
  ].join(' · ')
}

// "Over Acme Energy Ltd's ₦4,500,000.00 limit by ₦310,000.00 · owes ₦4,420,000.00 · this stay
// ₦390,000.00", or null within the limit.
export function overLine(check: CreditCheck): string | null {
  if (!check.over) return null
  const by = check.overBy ?? toAmount(dec(check.exposure).minus(check.limit))
  return `Over ${check.accountName}'s ${naira(check.limit)} limit by ${naira(by)} · owes ${naira(check.owes)} · this stay ${naira(check.thisBill)}`
}

// What the request held for this settlement says, while one is out.
export type Asked = { status: 'pending' | 'approved'; approverName: string; id: string }

export type SettleState = {
  // Settle to city ledger is chosen on the company folio (the default when offered).
  settling: boolean
  check: CreditCheck | null
  reason: string
  asked: Asked | undefined
  roomNumber: string | null
}

export type SettleButton = {
  label: string
  // check_out: send the check-out (with an approval when one is held); ask: open the approval
  // prompt; wait: a request is out, nothing to press yet.
  action: 'check_out' | 'ask' | 'wait'
  // Why it can't be pressed yet, in words, or null.
  blocked: string | null
}

export const REASON_MIN = 3

// The primary button of the sheet. Within the limit (or not settling): "Check out Room 412". Over
// it, for someone with credit_limit.exceed: "Settle over the limit"; for anyone else: "Ask for
// approval", then "Check out Room 412" once approved.
export function settleButton(state: SettleState): SettleButton {
  const room = state.roomNumber ? `Check out Room ${state.roomNumber}` : 'Check out'
  const over = state.settling ? (state.check?.over ?? null) : null
  if (!over) return { label: room, action: 'check_out', blocked: null }
  const needsReason =
    state.reason.trim().length < REASON_MIN ? 'Add a reason for going over the limit.' : null
  if (over === 'exceed') {
    return { label: 'Settle over the limit', action: 'check_out', blocked: needsReason }
  }
  if (state.asked?.status === 'approved') return { label: room, action: 'check_out', blocked: null }
  if (state.asked?.status === 'pending') {
    return {
      label: `Waiting for ${state.asked.approverName}`,
      action: 'wait',
      blocked: `Waiting for ${state.asked.approverName} to approve.`,
    }
  }
  return { label: 'Ask for approval', action: 'ask', blocked: needsReason }
}

// "Kayode Ajibola checked out of 412 · Invoice KHL-000119 to Acme Energy Ltd"
export function checkedOutToast(done: {
  guestName: string
  roomNumber: string
  invoice: { number: string; accountName: string } | null
}): string {
  const base = `${done.guestName} checked out of ${done.roomNumber}`
  return done.invoice
    ? `${base} · Invoice ${done.invoice.number} to ${done.invoice.accountName}`
    : base
}
