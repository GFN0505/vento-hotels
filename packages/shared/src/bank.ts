// Bank reconciliation (spec: docs/specs/stage-5-bank-reconciliation.md): money out on a company bank
// account's statement, tied to what Vento recorded (a supplier bill payment, a petty cash top-up) or
// posted from the line as a bank charge, and the monthly reconciliation that signs the account off.
// Amounts are strings worked with decimal.js; months are calendar months (YYYY-MM).
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { idSchema } from './ids.ts'
import { addMonths, monthLabel, monthLastDay } from './ledger.ts'
import { dec, formatMoney, toAmount } from './money.ts'

// What a debit line can be tied to. Tax remittances joined with brick 8, a paid payroll run's
// salaries with brick 13.
export const BANK_LINK_KINDS = [
  'bill_payment',
  'top_up',
  'bank_charge',
  'tax_remittance',
  'payroll_payment',
] as const
export type BankLinkKind = (typeof BANK_LINK_KINDS)[number]
export const BANK_RECORD_KINDS = [
  'bill_payment',
  'top_up',
  'tax_remittance',
  'payroll_payment',
] as const
export type BankRecordKind = (typeof BANK_RECORD_KINDS)[number]

export const BANK_REASON_MIN = 5

// The reconciliation's items: money in Vento not yet on the statement, and so on.
export const RECONCILIATION_ITEM_KINDS = [
  'desk_transfer',
  'receipt',
  'bill_payment',
  'top_up',
  'tax_remittance',
  'payroll_payment',
] as const
export type ReconciliationItemKind = (typeof RECONCILIATION_ITEM_KINDS)[number]

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// The arithmetic of the page (spec: "Reconciliation"): statement closing + money in not yet on the
// statement (in the books, not yet at the bank) − money out not yet on the statement − lines on the
// statement Vento records after the month (signed: in positive) − ledger balance. What's left is the
// statement lines not yet in Vento (signed), so ₦0.00 once every line is explained.
export function reconciliationDifference(input: {
  closing: string
  moneyIn: string
  moneyOut: string
  later: string
  ledger: string
}): string {
  return toAmount(
    dec(input.closing)
      .plus(input.moneyIn)
      .minus(input.moneyOut)
      .minus(input.later)
      .minus(input.ledger),
  )
}

// "Difference ₦25,000.00 — match or post the items first."
export const bankDifferenceWords = (difference: string) =>
  `Difference ${naira(toAmount(dec(difference).abs()))} — match or post the items first.`

// "Import November's statement first."
export const importFirstWords = (month: string) =>
  `Import ${monthLabel(month, false)}'s statement first.`

export const signEarlierWords = (month: string) => `Sign off ${monthLabel(month, false)} first.`

// "November isn't over yet. Sign it off from 1 Dec 2026."
export function notOverWords(month: string): string {
  const next = addMonths(month, 1)
  return `${monthLabel(month, false)} isn't over yet. Sign it off from 1 ${monthLabel(next, false).slice(0, 3)} ${next.slice(0, 4)}.`
}

export const monthEnd = monthLastDay

export const bankAccountsSchema = z.object({
  items: z.array(
    z.object({
      id: idSchema,
      // "Zenith Bank ••••4471", "Zenith ••••4471"
      label: z.string(),
      short: z.string(),
      companyId: idSchema,
      companyName: z.string(),
      currency: z.string(),
      // The ledger account it maps to ("1110 Bank accounts"), null when not mapped.
      ledgerAccount: z.string().nullable(),
      lastSigned: z
        .object({ month: z.string(), byName: z.string(), at: z.iso.datetime() })
        .nullable(),
      // The month the Bank tab opens on: the first not signed, or the latest with a statement.
      month: z.string().nullable(),
      // Statement lines waiting (unmatched, either way) on the account.
      waiting: z.number().int(),
    }),
  ),
})
export type BankAccounts = z.infer<typeof bankAccountsSchema>

export const reconciliationItemSchema = z.object({
  id: idSchema,
  kind: z.enum(RECONCILIATION_ITEM_KINDS),
  date: calendarDateSchema,
  // "Bariga Fresh Fish Ltd · INV-2041 · ref ZEN/TRF/88213"
  words: z.string(),
  amount: z.string(),
  // What the item opens: a bill, the hotel's petty cash, a guest's stay, a corporate account.
  opens: z
    .object({
      to: z.enum(['bill', 'petty_cash', 'stay', 'corporate']),
      id: idSchema,
      propertyId: idSchema.nullable(),
    })
    .nullable(),
})
export type ReconciliationItem = z.infer<typeof reconciliationItemSchema>

export const reconciliationLineSchema = z.object({
  id: idSchema,
  date: calendarDateSchema,
  direction: z.enum(['in', 'out']),
  narration: z.string(),
  amount: z.string(),
  // "Not matched", "In Vento on 1 Dec 2026"
  note: z.string(),
  // Matched or posted to a record dated after the month (a timing item, already explained).
  later: z.boolean(),
})
export type ReconciliationLine = z.infer<typeof reconciliationLineSchema>

const section = <T extends z.ZodType>(item: T) =>
  z.object({ total: z.string(), items: z.array(item) })

// The figures and items as computed, stored as they were when the month was signed.
export const reconciliationFiguresSchema = z.object({
  closing: z.object({
    balance: z.string().nullable(),
    date: calendarDateSchema.nullable(),
    source: z.enum(['import', 'typed']).nullable(),
    byName: z.string().nullable(),
  }),
  ledgerBalance: z.string(),
  moneyIn: section(reconciliationItemSchema),
  moneyOut: section(reconciliationItemSchema),
  // Lines on the statement that Vento records after the month (signed: money in positive).
  later: section(reconciliationLineSchema),
  // Statement lines nobody matched or posted.
  notInVento: section(reconciliationLineSchema),
  difference: z.string().nullable(),
})
export type ReconciliationFigures = z.infer<typeof reconciliationFiguresSchema>

export const reconciliationViewSchema = z.object({
  account: z.object({
    id: idSchema,
    label: z.string(),
    short: z.string(),
    currency: z.string(),
    companyId: idSchema,
    companyName: z.string(),
    ledgerAccount: z.string().nullable(),
  }),
  month: z.string(),
  // Months with a statement, newest first, each signed or not (the month picker).
  months: z.array(z.object({ month: z.string(), signed: z.boolean() })),
  // Why the page can't show figures yet ("Reconciliation is NGN only for now.", "Map … first.",
  // "Import November's statement first."), else null.
  notice: z.string().nullable(),
  figures: reconciliationFiguresSchema.nullable(),
  signed: z.object({ byName: z.string(), at: z.iso.datetime() }).nullable(),
  // What stops Sign off, in the spec's words; empty when it can be signed.
  blockers: z.array(z.string()),
  can: z.object({ setClosing: z.boolean(), signOff: z.boolean() }),
})
export type ReconciliationView = z.infer<typeof reconciliationViewSchema>

// A debit line in Matching › Money out.
export const debitSuggestionSchema = z.object({
  kind: z.enum(BANK_RECORD_KINDS),
  recordId: idSchema,
  confidence: z.enum(['high_reference', 'medium_amount']),
  // "Bariga Fresh Fish Ltd · INV-2041 · ₦416,500.00 · paid 8 Dec 2026"
  words: z.string(),
  canAccept: z.boolean(),
})
export type DebitSuggestion = z.infer<typeof debitSuggestionSchema>

export const debitLinkSchema = z.object({
  id: idSchema,
  kind: z.enum(BANK_LINK_KINDS),
  // "Bill payment · Bariga Fresh Fish Ltd · INV-2041", "Bank charge · 6130 Bank charges"
  words: z.string(),
  byName: z.string(),
  at: z.iso.datetime(),
  journalNumber: z.string().nullable(),
  // Unmatch (or Reverse for a bank charge) is refused once the line's month is signed.
  canUndo: z.boolean(),
})
export type DebitLink = z.infer<typeof debitLinkSchema>

export const debitLineViewSchema = z.object({
  id: idSchema,
  bankAccountId: idSchema,
  date: calendarDateSchema,
  narration: z.string(),
  reference: z.string().nullable(),
  // "Zenith ••••4471"
  account: z.string(),
  amount: z.string(),
  ageDays: z.number().int(),
  ageWords: z.string(),
  over: z.boolean(),
  suggestion: debitSuggestionSchema.nullable(),
  link: debitLinkSchema.nullable(),
})
export type DebitLineView = z.infer<typeof debitLineViewSchema>

export const debitCandidateSchema = z.object({
  kind: z.enum(BANK_RECORD_KINDS),
  id: idSchema,
  date: calendarDateSchema,
  words: z.string(),
  hotelName: z.string(),
  amount: z.string(),
  sameAmount: z.boolean(),
  daysApart: z.number().int(),
})
export type DebitCandidate = z.infer<typeof debitCandidateSchema>

export const chargeOptionsSchema = z.object({
  // Expense accounts of the account's company ("6130 Bank charges").
  accounts: z.array(z.object({ id: idSchema, label: z.string() })),
  hotels: z.array(z.object({ id: idSchema, name: z.string() })),
  // The account a bank charge usually goes to (6130 Bank charges), when the company has it.
  suggested: idSchema.nullable(),
})
export type ChargeOptions = z.infer<typeof chargeOptionsSchema>

const reason = z
  .string()
  .trim()
  .min(BANK_REASON_MIN, 'Add a reason.')
  .max(200, 'Use 200 characters or fewer')
const key = { idempotencyKey: z.uuidv7() }
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick a month')

export const setClosingSchema = z.object({
  ...key,
  bankAccountId: idSchema,
  month,
  balance: z
    .string()
    .trim()
    .regex(/^-?\d{1,12}(\.\d{1,2})?$/, 'Enter the closing balance, up to 2 decimals'),
})
export type SetClosingInput = z.input<typeof setClosingSchema>

export const signOffSchema = z.object({
  ...key,
  bankAccountId: idSchema,
  month,
  pin: z.string().regex(/^\d{4,6}$/, 'Enter your PIN'),
})
export type SignOffInput = z.input<typeof signOffSchema>

export const matchDebitSchema = z.object({
  ...key,
  propertyId: idSchema,
  lineId: idSchema,
  kind: z.enum(BANK_RECORD_KINDS),
  recordId: idSchema,
  how: z.enum(['accepted', 'manual']),
  // Only when the record is outside the date window.
  reason: reason.optional(),
})
export type MatchDebitInput = z.input<typeof matchDebitSchema>

export const postChargeSchema = z.object({
  ...key,
  propertyId: idSchema,
  lineId: idSchema,
  accountId: idSchema,
  // The hotel of the company the charge is booked to.
  hotelId: idSchema,
})
export type PostChargeInput = z.input<typeof postChargeSchema>

export const undoDebitSchema = z.object({ ...key, linkId: idSchema, reason })
export type UndoDebitInput = z.input<typeof undoDebitSchema>

// The opening amount of a lone debit the reconciliation can show as negative: "−₦52.50".
export const signedNaira = (amount: string) =>
  dec(amount).isNegative() ? `−${naira(toAmount(dec(amount).abs()))}` : naira(amount)
