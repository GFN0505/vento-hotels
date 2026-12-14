// The Allocate panel's drafts and the rows they send (Stage 5 brick 3): kept apart from the panel so
// they are plain functions, tested on their own.
import { dec, type OpenInvoice, toAmount, WHT_GUARD_PERCENT, whtOverGuard } from '@vento/shared'
import { cleanAmount } from './format'

export type AllocationDraft = {
  amount: string
  wht: boolean
  whtAmount: string
  certificate: string
  awaited: boolean
}
export type AllocationDrafts = Record<string, AllocationDraft>

// What the panel starts with: this receipt's allocation now plus the oldest-first suggestion.
export function draftsFrom(invoices: readonly OpenInvoice[]): AllocationDrafts {
  const drafts: AllocationDrafts = {}
  for (const invoice of invoices) {
    const start = dec(invoice.current).plus(invoice.suggested)
    drafts[invoice.id] = {
      amount: start.greaterThan(0) ? toAmount(start) : '',
      wht: invoice.currentWht !== null,
      whtAmount: invoice.currentWht?.amount ?? '',
      certificate: invoice.currentWht?.certificateNumber ?? '',
      awaited: invoice.currentWht ? invoice.currentWht.certificateNumber === null : true,
    }
  }
  return drafts
}

export type AllocationRowOut = {
  invoiceId: string
  amount: string
  wht?: { amount: string; certificateNumber: string | null } | null
}

// The rows to send, or the first problem to show.
export function rowsFrom(
  invoices: readonly OpenInvoice[],
  drafts: AllocationDrafts,
): { rows: AllocationRowOut[] } | { problem: string } {
  const rows: AllocationRowOut[] = []
  for (const invoice of invoices) {
    const draft = drafts[invoice.id]
    if (!draft) continue
    const amount = cleanAmount(draft.amount)
    if (amount === null) return { problem: `Enter an amount like 540,000.00 on ${invoice.label}.` }
    let wht: AllocationRowOut['wht'] = null
    if (draft.wht) {
      const whtAmount = cleanAmount(draft.whtAmount)
      if (!whtAmount || dec(whtAmount).lessThanOrEqualTo(0)) {
        return { problem: `Enter the WHT deducted on ${invoice.label}.` }
      }
      const certificate = draft.certificate.trim()
      if (!draft.awaited && !certificate) {
        return { problem: `Enter the certificate number on ${invoice.label}, or tick Awaited.` }
      }
      // The server's guard, said before saving: WHT sits beside this payment's money on the
      // invoice, at most WHT_GUARD_PERCENT of what the row settles.
      if (amount === '' || dec(amount).isZero()) {
        return { problem: `Allocate this payment's money to ${invoice.label} to record WHT on it.` }
      }
      if (whtOverGuard(amount, whtAmount)) {
        return {
          problem: `WHT on ${invoice.label} can be at most ${WHT_GUARD_PERCENT}% of what it settles. Check the remittance advice.`,
        }
      }
      wht = { amount: whtAmount, certificateNumber: draft.awaited ? null : certificate }
    }
    if ((amount === '' || dec(amount).isZero()) && !wht) continue
    rows.push({ invoiceId: invoice.id, amount: amount || '0', wht })
  }
  return { rows }
}
