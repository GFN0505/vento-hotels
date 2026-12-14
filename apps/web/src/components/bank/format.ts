// Words for Finance › Bank (spec: stage-5-bank-reconciliation.md, "UI copy"). Pure, so they are
// tested without a browser.
import { formatMoney, formatRateDate, signedNaira } from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
export const shortDate = (date: string) => formatRateDate(date, false)
export { signedNaira }

// "Signed by Kunle Ade, 2 Dec 2026"
export const signedLine = (signed: { byName: string; at: string }) =>
  `Signed by ${signed.byName}, ${formatRateDate(
    new Date(signed.at).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }),
    true,
  )}`

// A typed closing balance: digits, an optional minus and up to 2 decimals; commas and ₦ ignored.
export function cleanBalance(text: string): string | null {
  const value = text.replace(/[₦,\s]/g, '')
  return /^-?\d{1,12}(\.\d{1,2})?$/.test(value) ? value : null
}
