// Words for Finance › Bills, Suppliers and Petty cash (spec: stage-5-suppliers-bills.md, "UI copy").
// Pure, so they are tested without a browser.
import {
  BILL_STATUS_LABELS,
  type BillRow,
  type BillStatus,
  dec,
  formatMoney,
  formatRateDate,
  toAmount,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
export const shortDate = (date: string) => formatRateDate(date, false)
export const longDate = (date: string) => formatRateDate(date, true)

export const BILL_TONES: Record<BillStatus, 'emerald' | 'amber' | 'slate' | 'blue' | 'rose'> = {
  draft: 'slate',
  pending_approval: 'amber',
  approved: 'blue',
  part_paid: 'blue',
  paid: 'emerald',
  void: 'slate',
}

// An open bill past its due date reads Overdue, in rose; everything else by its status.
export function billBadge(row: Pick<BillRow, 'status' | 'overdue'>) {
  if (row.overdue) return { label: 'Overdue', tone: 'rose' as const }
  return { label: BILL_STATUS_LABELS[row.status], tone: BILL_TONES[row.status] }
}

// "3 bills · ₦1,250,000.00", "No bills"
export function countLine(fact: { count: number; amount: string }): string {
  if (fact.count === 0) return 'No bills'
  return `${fact.count} ${fact.count === 1 ? 'bill' : 'bills'} · ${naira(fact.amount)}`
}

// "Over your ₦500,000.00 limit. A GM, finance or the owner approves it."
export function overLimitLine(limit: string | null): string {
  if (limit === null) return ''
  if (dec(limit).isZero()) return "You can't approve bills. A GM, finance or the owner approves it."
  return `Over your ${naira(limit)} limit. A GM, finance or the owner approves it.`
}

export const withinLimit = (limit: string | null, total: string) =>
  limit === null || (!dec(limit).isZero() && dec(total).lessThanOrEqualTo(limit))

// D42: one rule for bills, orders and requisitions, said to the person in front of the form.
// Nobody approves what they entered; the owner approves their own, marked self-approved.
export function approvalLine(p: {
  limit: string | null
  total: string
  owner: boolean
  // The reader entered the bill.
  own: boolean
}): string {
  const within = withinLimit(p.limit, p.total)
  if (p.owner && within) {
    return "As the owner, you approve it yourself. It's marked self-approved on your daily report."
  }
  if (p.own && !p.owner) return 'You raised this bill, so someone else approves it.'
  return overLimitLine(p.limit)
}

// "••••4455" for a supplier's account number in lists.
export const maskAccount = (accountNumber: string | null) =>
  accountNumber ? `••••${accountNumber.slice(-4)}` : null

// A signed petty cash amount: "+ ₦100,000.00" in, "− ₦12,000.00" out.
export function signedNaira(amount: string): string {
  const value = dec(amount)
  if (value.isZero()) return naira('0.00')
  return `${value.lessThan(0) ? '−' : '+'} ${naira(toAmount(value.abs()))}`
}

// What a typed amount means as money, or undefined when it isn't one ("1,250" → "1250.00").
export function amountOf(typed: string): string | undefined {
  const clean = typed.replace(/[₦,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return undefined
  return toAmount(clean)
}
