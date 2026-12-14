// Words and figures for corporate accounts and the city ledger, as the spec's UI copy writes them
// (docs/specs/stage-1-city-ledger.md, "UI copy"). Pure, so they are tested without a browser;
// amounts go through @vento/shared's decimal helpers, never floats.
import {
  type AccountDetail,
  type CreditStatus,
  type CreditView,
  dec,
  formatMoney,
  formatRateDate,
  type InvoiceRow,
  PAYS_FOR_WORDS,
  type PaysFor,
  toAmount,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export type Tone = 'emerald' | 'amber' | 'rose' | 'slate'

// The credit status badge: Within limit, Near the limit (amber at 80%), Over limit, Rates only.
export const CREDIT_TONES: Record<CreditStatus, Tone> = {
  within: 'emerald',
  near: 'amber',
  over: 'rose',
  rates_only: 'slate',
}

// The meter's fill: brand within the limit, amber near it, rose over it (design-system: credit
// meter, always with words beside it).
export const METER_FILL: Record<CreditStatus, string> = {
  within: 'bg-pri',
  near: 'bg-am-dot',
  over: 'bg-ro-dot',
  rates_only: 'bg-sl-dot',
}

// "₦13,450,000.00 of ₦10,000,000.00", or null when the reader has no figures or no credit.
export function usedOf(credit: Pick<CreditView, 'status' | 'exposure' | 'limit'>): string | null {
  if (credit.status === 'rates_only' || credit.exposure === null) return null
  return `${naira(credit.exposure)} of ${naira(credit.limit)}`
}

// "₦10,580,000.00 left", or "₦310,000.00 over" when the exposure is past the limit.
export function leftWords(credit: Pick<CreditView, 'status' | 'left'>): string | null {
  if (credit.status === 'rates_only' || credit.left === null) return null
  const left = dec(credit.left)
  return left.isNegative() ? `${naira(toAmount(left.abs()))} over` : `${naira(credit.left)} left`
}

// "Pays for room nights", "Pays for everything", "Rates only".
export const paysForSentence = (paysFor: PaysFor) => {
  const words = PAYS_FOR_WORDS[paysFor]
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// The account header's facts line: "TIN 10293847-0001 · RC 845512 · 30-day terms · Pays for room
// nights". RC numbers are stored with their prefix ("RC 845512").
export function factsLine(
  account: Pick<AccountDetail, 'tin' | 'rcNumber' | 'paymentTermsDays' | 'paysFor'>,
): string {
  return [
    account.tin ? `TIN ${account.tin}` : null,
    account.rcNumber,
    `${account.paymentTermsDays}-day terms`,
    paysForSentence(account.paysFor),
  ]
    .filter(Boolean)
    .join(' · ')
}

// An invoice's status badge: Open and Part paid amber, Paid emerald, Void slate, and past its terms
// rose with "15 days past terms".
export function invoiceBadge(invoice: Pick<InvoiceRow, 'status' | 'pastTermsDays'>): {
  tone: Tone
  label: string
} {
  if (invoice.status === 'void') return { tone: 'slate', label: 'Void' }
  if (invoice.status === 'paid') return { tone: 'emerald', label: 'Paid' }
  if (invoice.pastTermsDays > 0) {
    const days = invoice.pastTermsDays
    return { tone: 'rose', label: `${days} ${days === 1 ? 'day' : 'days'} past terms` }
  }
  return { tone: 'amber', label: invoice.status === 'part_paid' ? 'Part paid' : 'Open' }
}

// The statement's default period: the first day of last month to the company's latest business
// date ("1 Oct – 25 Nov 2026" when the business date is 25 Nov 2026).
export function statementDefaults(asOf: string): { from: string; to: string } {
  const [y, m] = asOf.split('-').map(Number) as [number, number]
  const year = m === 1 ? y - 1 : y
  const month = m === 1 ? 12 : m - 1
  return { from: `${year}-${String(month).padStart(2, '0')}-01`, to: asOf }
}

// "1 Oct – 25 Nov 2026", "3–25 Nov 2026"
export function periodWords(from: string, to: string): string {
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${formatRateDate(from)} – ${formatRateDate(to)}`
  if (from.slice(0, 7) === to.slice(0, 7)) {
    return `${Number(from.slice(8))}–${formatRateDate(to)}`
  }
  return `${formatRateDate(from, false)} – ${formatRateDate(to)}`
}

// The ageing bar's four parts, as shares of what is open (0 when nothing is).
export function ageingShares(ageing: {
  d0_30: string
  d31_60: string
  d61_90: string
  d90: string
}): number[] {
  const parts = [ageing.d0_30, ageing.d31_60, ageing.d61_90, ageing.d90].map((v) =>
    dec(v).greaterThan(0) ? dec(v) : dec('0'),
  )
  const sum = parts.reduce((total, part) => total.plus(part), dec('0'))
  if (sum.isZero()) return [0, 0, 0, 0]
  return parts.map((part) => part.times(100).dividedBy(sum).toDecimalPlaces(1).toNumber())
}

// A balance as the account page shows it: owed, or "Credit ₦200,000.00" when overpaid.
export function balanceWords(balance: string): string {
  const value = dec(balance)
  return value.isNegative() ? `Credit ${naira(toAmount(value.abs()))}` : naira(balance)
}

// The short name the front desk says aloud: "to Acme" for Acme Energy Ltd.
export const shortName = (name: string) => name.split(' ')[0] ?? name

// --- Receive to city ledger ------------------------------------------------------------------------

type Preview = { entityName: string; accountName: string; owes: string; after: string }

// "Acme Energy Ltd owes Kora Hospitality Ltd ₦4,420,000.00 · after this ₦3,880,000.00"
export function owesLine(preview: Preview): string {
  const after = dec(preview.after)
  const afterWords = after.isNegative()
    ? `Credit ${naira(toAmount(after.abs()))}`
    : naira(preview.after)
  return `${preview.accountName} owes ${preview.entityName} ${naira(preview.owes)} · after this ${afterWords}`
}

// --- Allocate (Stage 5 brick 3) ---------------------------------------------------------------------

// A typed amount as the server takes it ("1,720,000" → "1720000"), "" when blank, null when it
// isn't money at all.
export function cleanAmount(typed: string): string | null {
  const value = typed.replaceAll(',', '').replace('₦', '').trim()
  if (value === '') return ''
  return /^\d{1,12}(\.\d{1,2})?$/.test(value) ? value : null
}

// "Allocated ₦2,260,000.00 · Unallocated ₦0.00", or what is over the receipt (or credit note).
export function allocatedLine(
  receipt: string,
  amounts: readonly string[],
  noun: 'receipt' | 'credit note' = 'receipt',
): string {
  const allocated = amounts.reduce((sum, a) => sum.plus(cleanAmount(a) || '0'), dec('0'))
  const left = dec(receipt).minus(allocated)
  if (left.isNegative()) {
    return `Allocated ${naira(toAmount(allocated))} · ${naira(toAmount(left.abs()))} more than the ${noun}`
  }
  return `Allocated ${naira(toAmount(allocated))} · Unallocated ${naira(toAmount(left))}`
}

// "WHT ₦75,000.00 · Awaited", "WHT ₦75,000.00 · FIRS/WHT/2026/0457"
export const whtWords = (wht: { amount: string; certificateNumber: string | null }) =>
  `WHT ${naira(wht.amount)} · ${wht.certificateNumber ?? 'Awaited'}`

// "Credit note KHL-CN-000001 · against KHL-000120 · Rate correction"; waiting ones say so.
export function creditNoteWords(
  note: { number: string | null; status: string; reason: string; amount: string },
  invoiceNumber: string,
): string {
  const name = note.number ? `Credit note ${note.number}` : `Credit note ${naira(note.amount)}`
  return `${name} · against ${invoiceNumber} · ${note.reason}`
}

// Why the line looks like this account's: "account number", "invoice number", "name".
export const SUGGESTION_REASONS = {
  account_number: 'account number',
  invoice_number: 'invoice number',
  name: 'name',
} as const
