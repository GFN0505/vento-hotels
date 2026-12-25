// How payments read by method: one method by name ("₦15,000.00 taken · POS · Moniepoint · Desk 1"),
// a split with each method's own amount ("₦10,000.00 POS + ₦5,000.00 cash"). Bug report P1-4: the
// toast and the reservation's Deposit card named only the first payment's method.
import { dec, type PaymentView, toAmount } from '@vento/shared'
import { naira } from './format'

type Paid = Pick<
  PaymentView,
  'method' | 'direction' | 'amountNgn' | 'changeNgn' | 'terminalLabel' | 'voided'
>

const LABEL: Record<PaymentView['method'], string> = {
  cash: 'cash',
  bank_transfer: 'transfer',
  pos_terminal: 'POS',
  paystack: 'Paystack',
  city_ledger: 'city ledger',
  brought_forward: 'brought forward',
}

// Payments in that still stand, summed per method in the order first taken.
function byMethod(payments: readonly Paid[]) {
  const sums = new Map<Paid['method'], ReturnType<typeof dec>>()
  for (const p of payments) {
    if (p.direction !== 'in' || p.voided) continue
    sums.set(p.method, (sums.get(p.method) ?? dec('0')).plus(p.amountNgn))
  }
  return [...sums].map(([method, sum]) => ({ method, amount: toAmount(sum) }))
}

function total(parts: { amount: string }[]) {
  return naira(toAmount(parts.reduce((sum, p) => sum.plus(p.amount), dec('0'))))
}

function split(parts: { method: Paid['method']; amount: string }[]) {
  return parts.map((p) => `${naira(p.amount)} ${LABEL[p.method]}`).join(' + ')
}

// "Paystack", or "₦98,128.14 Paystack + ₦131,871.86 POS".
export function methodsSplit(payments: readonly Paid[]): string {
  const parts = byMethod(payments)
  const [only] = parts
  if (!only) return ''
  return parts.length === 1 ? LABEL[only.method] : split(parts)
}

// "₦230,000.00 · Paystack", or "₦230,000.00 · ₦98,128.14 Paystack + ₦131,871.86 POS".
export function methodsWords(payments: readonly Paid[]): string {
  const parts = byMethod(payments)
  if (parts.length === 0) return naira('0.00')
  return `${total(parts)} · ${methodsSplit(payments)}`
}

// The toast after Take payment.
export function takenWords(payments: readonly Paid[]): string {
  const parts = byMethod(payments)
  const [only] = parts
  const change = payments.reduce((sum, p) => sum.plus(p.changeNgn), dec('0'))
  const changeWords = change.greaterThan(0) ? ` · ${naira(toAmount(change))} change` : ''
  if (!only) return `${naira('0.00')} taken`
  if (parts.length > 1) return `${total(parts)} taken · ${split(parts)}${changeWords}`
  const terminal = payments.find((p) => p.method === 'pos_terminal')?.terminalLabel
  const how = only.method === 'pos_terminal' && terminal ? `POS · ${terminal}` : LABEL[only.method]
  return `${total(parts)} taken · ${how}${changeWords}`
}

// The toast after Take deposit (bug report P3-2): what came in and what of the deposit is still due,
// or that it is paid in full. "₦50,000.00 received by transfer · ₦58,000.00 deposit still due".
export function depositTakenWords(payments: readonly Paid[], depositDue: string): string {
  const parts = byMethod(payments)
  const [only] = parts
  const received = parts.reduce((sum, p) => sum.plus(p.amount), dec('0'))
  const how = !only ? '' : parts.length === 1 ? ` by ${LABEL[only.method]}` : ` · ${split(parts)}`
  const change = payments.reduce((sum, p) => sum.plus(p.changeNgn), dec('0'))
  const changeWords = change.greaterThan(0) ? ` · ${naira(toAmount(change))} change` : ''
  const left = dec(depositDue).minus(received)
  const after = left.greaterThan(0)
    ? `${naira(toAmount(left))} deposit still due`
    : 'deposit paid in full'
  return `${naira(toAmount(received))} received${how}${changeWords} · ${after}`
}
