// The city ledger's pure rules (spec: docs/specs/stage-1-city-ledger.md): invoice numbers, the
// oldest-first application of receipts (decided 29 Nov: worked out at read time, nothing stored),
// ageing buckets, an invoice's status and the amount in words. Balances are derived, never stored:
// balance = issued invoices − active receipts, per account per company.
import { z } from 'zod'
import { nightsBetween } from './dates.ts'
import { dec, toAmount } from './money.ts'

// --- Invoice numbers ------------------------------------------------------------------------------

export const invoicePrefixSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2,5}$/, 'Use 2 to 5 capital letters, like KHL')
export const firstInvoiceNumberSchema = z
  .number()
  .int('Use a whole number')
  .min(1, 'Use 1 or more')
  .max(999_999, 'Use 999999 or less')

// "KHL-000119": per company, gapless, never reused.
export function formatInvoiceNumber(prefix: string, number: number): string {
  return `${prefix}-${String(number).padStart(6, '0')}`
}

const SUFFIXES = new Set(['LTD', 'LIMITED', 'PLC', 'NIG', 'NIGERIA'])

// A starting suggestion from the company's name: its initials (a word in capitals counts whole),
// three letters at most. "Kora Hospitality Ltd" → KHL, "Kora Hotels Abuja Ltd" → KHA, "Kora PH Ltd"
// → KPH. Finance can change it until the first invoice.
export function suggestInvoicePrefix(name: string): string {
  const words = name
    .replace(/[^A-Za-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const initials = words
    .map((word) =>
      word.length > 1 && word === word.toUpperCase() && !SUFFIXES.has(word) ? word : word[0],
    )
    .join('')
    .toUpperCase()
  const letters = initials.slice(0, 3)
  if (letters.length >= 2) return letters
  const fallback = (words[0] ?? 'INV').toUpperCase().slice(0, 3)
  return fallback.length >= 2 ? fallback : 'INV'
}

// --- Oldest first ---------------------------------------------------------------------------------

export type LedgerInvoice = {
  id: string
  issueDate: string
  // Ties on a date: the invoice number (opening balances first by their date and id).
  order: string
  amount: string
}
export type LedgerReceipt = { id: string; receivedOn: string; order: string; amount: string }

export type Applied = { invoiceId: string; amount: string }
export type Allocation = {
  // What is still open on each invoice after every receipt.
  open: Map<string, string>
  // What each receipt paid, oldest invoice first.
  byReceipt: Map<string, Applied[]>
  // Receipts beyond every invoice: credit on the account.
  credit: string
  balance: string
}

const byDate =
  <T extends { order: string }>(date: (item: T) => string) =>
  (a: T, b: T) =>
    date(a) === date(b) ? a.order.localeCompare(b.order) : date(a) < date(b) ? -1 : 1

// Receipts in the order received pay the oldest open invoices first. Voided invoices are left out
// by the caller. The open amounts and the credit always add up to the balance.
export function applyOldestFirst(
  invoices: readonly LedgerInvoice[],
  receipts: readonly LedgerReceipt[],
): Allocation {
  const ordered = [...invoices].sort(byDate((i) => i.issueDate))
  const open = new Map(ordered.map((i) => [i.id, dec(i.amount)]))
  const byReceipt = new Map<string, Applied[]>()
  let credit = dec('0')
  for (const receipt of [...receipts].sort(byDate((r) => r.receivedOn))) {
    let left = dec(receipt.amount)
    const applied: Applied[] = []
    for (const invoice of ordered) {
      if (left.lessThanOrEqualTo(0)) break
      const owed = open.get(invoice.id) ?? dec('0')
      if (owed.lessThanOrEqualTo(0)) continue
      const take = owed.lessThan(left) ? owed : left
      open.set(invoice.id, owed.minus(take))
      left = left.minus(take)
      applied.push({ invoiceId: invoice.id, amount: toAmount(take) })
    }
    credit = credit.plus(left)
    byReceipt.set(receipt.id, applied)
  }
  const invoiced = ordered.reduce((sum, i) => sum.plus(i.amount), dec('0'))
  const received = receipts.reduce((sum, r) => sum.plus(r.amount), dec('0'))
  return {
    open: new Map([...open].map(([id, value]) => [id, toAmount(value)])),
    byReceipt,
    credit: toAmount(credit),
    balance: toAmount(invoiced.minus(received)),
  }
}

// A new payment of `amount` over the open invoices (oldest first): what it would pay on each, and
// what is left over as credit (the receive sheet's preview).
export function applyPayment(
  invoices: readonly (LedgerInvoice & { open: string })[],
  amount: string,
): { applied: (Applied & { open: string })[]; credit: string } {
  let left = dec(amount)
  const applied: (Applied & { open: string })[] = []
  for (const invoice of [...invoices].sort(byDate((i) => i.issueDate))) {
    if (left.lessThanOrEqualTo(0)) break
    const owed = dec(invoice.open)
    if (owed.lessThanOrEqualTo(0)) continue
    const take = owed.lessThan(left) ? owed : left
    left = left.minus(take)
    applied.push({ invoiceId: invoice.id, amount: toAmount(take), open: invoice.open })
  }
  return { applied, credit: toAmount(left.greaterThan(0) ? left : '0') }
}

// --- Ageing ---------------------------------------------------------------------------------------

export type Ageing = {
  d0_30: string
  d31_60: string
  d61_90: string
  d90: string
  // Open amounts whose due date is before the as-of date.
  pastTerms: string
  credit: string
  // The four buckets less any credit: always the balance.
  total: string
}
export const ageingSchema = z.object({
  d0_30: z.string(),
  d31_60: z.string(),
  d61_90: z.string(),
  d90: z.string(),
  pastTerms: z.string(),
  credit: z.string(),
  total: z.string(),
})

export const AGEING_LABELS = ['0–30 days', '31–60 days', '61–90 days', '90+ days'] as const

// Open amounts by days since issue as of a date (an invoice issued after it counts as 0–30).
export function ageingBuckets(
  items: readonly { issueDate: string; dueDate: string; open: string }[],
  asOf: string,
  credit = '0.00',
): Ageing {
  const sums = [dec('0'), dec('0'), dec('0'), dec('0')]
  let past = dec('0')
  for (const item of items) {
    const open = dec(item.open)
    if (open.lessThanOrEqualTo(0)) continue
    const days = item.issueDate < asOf ? nightsBetween(item.issueDate, asOf) : 0
    const bucket = days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3
    sums[bucket] = (sums[bucket] as ReturnType<typeof dec>).plus(open)
    if (item.dueDate < asOf) past = past.plus(open)
  }
  const [a, b, c, d] = sums as [ReturnType<typeof dec>, ...ReturnType<typeof dec>[]]
  return {
    d0_30: toAmount(a),
    d31_60: toAmount(b as ReturnType<typeof dec>),
    d61_90: toAmount(c as ReturnType<typeof dec>),
    d90: toAmount(d as ReturnType<typeof dec>),
    pastTerms: toAmount(past),
    credit: toAmount(credit),
    total: toAmount(sums.reduce((sum, x) => sum.plus(x), dec('0')).minus(credit)),
  }
}

// --- An invoice's status -------------------------------------------------------------------------

export const INVOICE_STATUSES = ['open', 'part_paid', 'paid', 'void'] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]
export const invoiceStatusSchema = z.enum(INVOICE_STATUSES)
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  open: 'Open',
  part_paid: 'Part paid',
  paid: 'Paid',
  void: 'Void',
}

export function invoiceStatus(invoice: {
  amount: string
  open: string
  voided: boolean
}): InvoiceStatus {
  if (invoice.voided) return 'void'
  const open = dec(invoice.open)
  if (open.lessThanOrEqualTo(0)) return 'paid'
  return open.lessThan(invoice.amount) ? 'part_paid' : 'open'
}

// Days past the due date with money still open, as of a date (0 when within terms or paid).
export function daysPastTerms(invoice: { dueDate: string; open: string }, asOf: string): number {
  if (dec(invoice.open).lessThanOrEqualTo(0) || invoice.dueDate >= asOf) return 0
  return nightsBetween(invoice.dueDate, asOf)
}

// --- Amount in words ------------------------------------------------------------------------------

const ONES = [
  '',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
]
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const SCALES = ['', 'thousand', 'million', 'billion']

function belowHundred(n: number): string {
  if (n < 20) return ONES[n] ?? ''
  const tens = TENS[Math.floor(n / 10)] ?? ''
  return n % 10 ? `${tens}-${ONES[n % 10]}` : tens
}

function belowThousand(n: number): string {
  const hundreds = Math.floor(n / 100)
  const rest = n % 100
  if (!hundreds) return belowHundred(rest)
  return rest ? `${ONES[hundreds]} hundred and ${belowHundred(rest)}` : `${ONES[hundreds]} hundred`
}

// Whole numbers up to 999,999,999,999 in British English: "one million, seven hundred and twenty
// thousand", "one million and fifty".
export function numberInWords(whole: string): string {
  const digits = whole.replace(/^0+/, '') || '0'
  if (digits === '0') return 'zero'
  const groups: number[] = []
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(Number(digits.slice(Math.max(0, end - 3), end)))
  }
  const parts: string[] = []
  groups.forEach((group, index) => {
    if (!group) return
    const scale = SCALES[groups.length - 1 - index] ?? ''
    const last = index === groups.length - 1
    const words = belowThousand(group)
    // "one million and fifty": a last group under a hundred joins with "and".
    if (last && parts.length && group < 100) parts.push(`and ${words}`)
    else parts.push(scale ? `${words} ${scale}` : words)
  })
  return parts
    .map((part, index) => (index === 0 ? part : part.startsWith('and ') ? ` ${part}` : `, ${part}`))
    .join('')
}

// "Three hundred and ninety thousand naira only", "… naira and fifty kobo only".
export function amountInWords(amount: string): string {
  const [whole = '0', fraction = '00'] = toAmount(dec(amount).abs()).split('.')
  const kobo = Number(fraction)
  const naira = `${numberInWords(whole)} naira`
  const text = kobo ? `${naira} and ${numberInWords(String(kobo))} kobo only` : `${naira} only`
  return text.charAt(0).toUpperCase() + text.slice(1)
}
