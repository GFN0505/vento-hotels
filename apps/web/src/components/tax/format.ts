// Words for Finance › Tax (spec: stage-5-tax-returns.md, "UI copy"). Pure, so they are tested without
// a browser.
import { formatMoney, formatRateDate, type TaxStatus } from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
export const shortDate = (date: string) => formatRateDate(date, false)

export const STATUS_TONES: Record<TaxStatus, 'emerald' | 'amber' | 'blue' | 'rose' | 'slate'> = {
  open: 'slate',
  overdue: 'rose',
  filed: 'blue',
  part_paid: 'amber',
  paid: 'emerald',
  nothing_to_pay: 'emerald',
}

// A typed amount: digits and up to 2 decimals; commas and ₦ ignored. Null when not an amount.
export function cleanAmount(text: string): string | null {
  const value = text.replace(/[₦,\s]/g, '')
  return /^\d{1,12}(\.\d{1,2})?$/.test(value) && Number(value) > 0 ? value : null
}

export const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024

// A receipt file's problem in words, or null when it can be sent.
export function receiptProblem(file: { type: string; size: number }): string | null {
  if (!(RECEIPT_TYPES as readonly string[]).includes(file.type)) {
    return 'Use a photo (JPEG or PNG) or a PDF of the receipt.'
  }
  if (file.size > RECEIPT_MAX_BYTES) return 'Use a file under 5 MB.'
  return null
}
