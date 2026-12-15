// Tax returns and remittances (spec: docs/specs/stage-5-tax-returns.md): per company (entity) and
// calendar month, VAT (output less input), consumption tax per state and WHT deducted per authority,
// read from posted ledger lines; filed with the figures frozen, then paid with a receipt (Dr the tax
// payable, Cr the bank). WHT suffered is a list. Amounts are strings worked with decimal.js.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { idSchema } from './ids.ts'
import { addMonths, monthLabel, monthLastDay } from './ledger.ts'
import { stateShortName } from './locale.ts'
import { dec, formatMoney, toAmount } from './money.ts'
import { formatRateDate } from './rates.ts'

// Stage 5 brick 13 adds the payroll remittances (PAYE per state, pension per PFA, NHF, NSITF, ITF):
// written by an approved payroll run with its figures, never filed or unfiled from the Tax page,
// paid there like a return.
export const TAX_RETURN_KINDS = [
  'vat',
  'consumption_tax',
  'wht',
  'paye',
  'pension',
  'nhf',
  'nsitf',
  'itf',
] as const
export type TaxReturnKind = (typeof TAX_RETURN_KINDS)[number]
export const taxReturnKindSchema = z.enum(TAX_RETURN_KINDS)
export const PAYROLL_TAX_KINDS = ['paye', 'pension', 'nhf', 'nsitf', 'itf'] as const
export const isPayrollKind = (kind: TaxReturnKind) =>
  (PAYROLL_TAX_KINDS as readonly string[]).includes(kind)
// A payroll remittance's scope: the state of PAYE, the PFA of pension, else who it is paid to.
const payrollScopeSchema = z.string().regex(/^[^:]{1,80}$/)

// Who a WHT rule's deductions are paid to (data on the rule, To verify): NRS, or the state IRS of
// the paying hotel's state.
export const WHT_AUTHORITIES = ['nrs', 'state_irs'] as const
export type WhtAuthority = (typeof WHT_AUTHORITIES)[number]

// A return's scope: 'NRS' (VAT, WHT to NRS) or a state code ('LA': its consumption tax, or WHT to
// its IRS).
export const NRS = 'NRS'
export const taxScopeSchema = z.string().regex(/^(NRS|[A-Z]{2})$/)

export const TAX_REASON_MIN = 5

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// --- The formulas (spec: "Main path"). Pinned by tax-returns.test.ts. ----------------------------

// A liability account's figure for the month (VAT output, consumption tax, WHT payable): credits −
// debits.
export const liabilityFigure = (credits: string, debits: string) =>
  toAmount(dec(credits).minus(debits))

// An asset account's figure (input VAT): debits − credits.
export const assetFigure = (debits: string, credits: string) => toAmount(dec(debits).minus(credits))

// What is to pay on a figure: the figure when above zero, else ₦0.00.
export const toPayOf = (figure: string) => (dec(figure).greaterThan(0) ? toAmount(figure) : '0.00')

// VAT: Net VAT = Output VAT − Input VAT; VAT to pay = Net VAT when above zero; a VAT credit when below.
export function vatFigures(output: string, input: string) {
  const net = toAmount(dec(output).minus(input))
  return {
    output: toAmount(output),
    input: toAmount(input),
    net,
    toPay: toPayOf(net),
    credit: dec(net).lessThan(0) ? toAmount(dec(net).negated()) : null,
  }
}

// --- Words ---------------------------------------------------------------------------------------

export const TAX_RETURN_LABELS: Record<TaxReturnKind, string> = {
  vat: 'VAT',
  consumption_tax: 'Consumption tax',
  wht: 'WHT deducted',
  paye: 'PAYE',
  pension: 'Pension',
  nhf: 'NHF',
  nsitf: 'NSITF',
  itf: 'ITF',
}

// "NRS", "Lagos State IRS", "FCT IRS".
export const authorityLabel = (scope: string) =>
  scope === NRS ? 'NRS' : scope === 'FC' ? 'FCT IRS' : `${stateShortName(scope)} State IRS`

// "VAT", "Consumption tax · Lagos", "WHT deducted · NRS".
export function returnLabel(kind: TaxReturnKind, scope: string): string {
  if (kind === 'vat') return 'VAT'
  if (kind === 'consumption_tax') return `Consumption tax · ${stateShortName(scope)}`
  if (kind === 'paye') return `PAYE · ${stateShortName(scope)}`
  if (kind === 'pension') return `Pension · ${scope}`
  if (kind === 'nhf' || kind === 'nsitf' || kind === 'itf') return TAX_RETURN_LABELS[kind]
  return `WHT deducted · ${authorityLabel(scope)}`
}

export const returnKey = (kind: TaxReturnKind, scope: string) => `${kind}:${scope}`
export function parseReturnKey(key: string): { kind: TaxReturnKind; scope: string } | null {
  const [kind, scope] = key.split(':')
  if (!kind || !scope) return null
  if (!(TAX_RETURN_KINDS as readonly string[]).includes(kind)) return null
  const scopeOk = isPayrollKind(kind as TaxReturnKind)
    ? payrollScopeSchema.safeParse(scope).success
    : taxScopeSchema.safeParse(scope).success
  if (!scopeOk) return null
  return { kind: kind as TaxReturnKind, scope }
}
export const returnKeySchema = z
  .string()
  .refine((value) => parseReturnKey(value) !== null, 'Pick a return')

// The due date: day N of the month after the return's month, or that month's last day when shorter.
export function dueDateOf(month: string, day: number): string {
  const next = addMonths(month, 1)
  const last = monthLastDay(next)
  const wanted = `${next}-${String(day).padStart(2, '0')}`
  return wanted > last ? last : wanted
}

// "Due 21 Jan", "Due 21 Jan (to verify)".
export const taxDueWords = (date: string, toVerify: boolean) =>
  `Due ${formatRateDate(date, false)}${toVerify ? ' (to verify)' : ''}`

// "You can file after 31 Dec."
export const fileAfterWords = (month: string) =>
  `You can file after ${formatRateDate(monthLastDay(month), false)}.`

export const nothingPostedIn = (month: string) => `Nothing posted in ${monthLabel(month, false)}`

export const vatCreditWords = (credit: string) =>
  `VAT credit ${naira(credit)} · not carried forward yet`

export const ledgerDiffersWords = (difference: string) =>
  `The ledger differs from the tax lines by ${naira(toAmount(dec(difference).abs()))} · check manual journals and Suspense`

// A tax mapped to several accounts: a payment clears one, so filing waits.
export const manyAccountsWords = (label: string, accounts: string) =>
  `${label} is mapped to more than one account (${accounts}). Map it to one account in Accounting › Account mapping first.`

// Consumption tax lines with no hotel belong to no state's return.
export const noHotelWords = (amount: string) =>
  `${naira(toAmount(dec(amount).abs()))} on the tax account has no hotel, so it is in no state's return · check manual journals`

export const changedSinceWords = (difference: string) =>
  `Changed since filed by ${naira(toAmount(dec(difference).abs()))} · include it in next month or amend with your accountant`

export const moreThanLeftWords = (left: string) =>
  `That's more than the ${naira(left)} still to pay.`

export const TAX_STATUSES = [
  'open',
  'overdue',
  'filed',
  'part_paid',
  'paid',
  'nothing_to_pay',
] as const
export type TaxStatus = (typeof TAX_STATUSES)[number]

// The card's state in words: "Open", "Overdue", "Filed", "Filed · ₦… of ₦… paid", "Paid 14 Jan ·
// receipt …", "Nothing to pay".
export function statusWords(input: {
  status: TaxStatus
  toPay: string
  paid: string
  lastPaid: { date: string; receipt: string } | null
}): string {
  switch (input.status) {
    case 'open':
      return 'Open'
    case 'overdue':
      return 'Overdue'
    case 'filed':
      return 'Filed'
    case 'part_paid':
      return `Filed · ${naira(input.paid)} of ${naira(input.toPay)} paid`
    case 'nothing_to_pay':
      return 'Nothing to pay'
    case 'paid':
      return input.lastPaid
        ? `Paid ${formatRateDate(input.lastPaid.date, false)} · receipt ${input.lastPaid.receipt}`
        : 'Paid'
  }
}

// Where a return stands: open (overdue after its due date) until filed; filed with nothing paid,
// part paid, or paid when the payments equal what is to pay; nothing to pay when filed at ₦0.00.
export function statusOf(input: {
  filed: boolean
  toPay: string
  paid: string
  dueDate: string | null
  today: string
}): TaxStatus {
  const overdue = input.dueDate !== null && input.today > input.dueDate
  if (!input.filed) return overdue ? 'overdue' : 'open'
  if (dec(input.toPay).isZero()) return 'nothing_to_pay'
  if (dec(input.paid).greaterThanOrEqualTo(input.toPay)) return 'paid'
  if (dec(input.paid).greaterThan(0)) return 'part_paid'
  return overdue ? 'overdue' : 'filed'
}

// --- Views ---------------------------------------------------------------------------------------

// A return's figures: the payable side (VAT output, consumption tax or WHT deducted), VAT's input
// side, the net, what is to pay, and the same sums from the stored tax lines (VAT and consumption
// tax only).
export const taxFiguresSchema = z.object({
  output: z.string(),
  input: z.string().nullable(),
  net: z.string(),
  toPay: z.string(),
  check: z.object({ output: z.string(), input: z.string().nullable(), net: z.string() }).nullable(),
  // Filed for a month before go-live, with the amount from the old system.
  preGoLive: z.boolean(),
})
export type TaxFigures = z.infer<typeof taxFiguresSchema>

export const taxPaymentSchema = z.object({
  id: idSchema,
  amount: z.string(),
  paidOn: calendarDateSchema,
  // "Zenith ••••4471"
  bank: z.string(),
  receiptNumber: z.string(),
  hasFile: z.boolean(),
  journalId: idSchema,
  journalNumber: z.string(),
  byName: z.string(),
  // Matched to a statement line in Matching › Money out.
  matched: z.boolean(),
  reversed: z.object({ byName: z.string(), reason: z.string() }).nullable(),
})
export type TaxPayment = z.infer<typeof taxPaymentSchema>

export const taxReturnCardSchema = z.object({
  key: z.string(),
  kind: taxReturnKindSchema,
  scope: z.string(),
  label: z.string(),
  // Who it is paid to: "NRS", "Lagos State IRS".
  authority: z.string(),
  // The account it is paid from ("2320 VAT output"); null when not mapped.
  account: z.string().nullable(),
  status: z.enum(TAX_STATUSES),
  statusWords: z.string(),
  due: z
    .object({
      date: calendarDateSchema,
      toVerify: z.boolean(),
      ruleId: idSchema,
      template: z.boolean(),
      words: z.string(),
    })
    .nullable(),
  // The live figures, from the ledger now.
  live: taxFiguresSchema,
  // The figures as filed, and who filed them.
  filed: z
    .object({
      returnId: idSchema,
      figures: taxFiguresSchema,
      filedOn: calendarDateSchema,
      byName: z.string(),
      reference: z.string().nullable(),
    })
    .nullable(),
  notes: z.array(z.string()),
  paid: z.string(),
  left: z.string(),
  payments: z.array(taxPaymentSchema),
  // What stops Mark filed, in the spec's words; empty when it can be filed.
  blockers: z.array(z.string()),
  // WHT rules the month's payments used that nobody has verified: Verify opens from the card.
  whtToVerify: z.array(z.object({ ruleId: idSchema, words: z.string() })),
  // A month before go-live: what can be filed at most (the payable account's opening balance less
  // earlier pre-go-live returns).
  preGoLiveCap: z.string().nullable(),
  can: z.object({ file: z.boolean(), unfile: z.boolean(), pay: z.boolean() }),
})
export type TaxReturnCard = z.infer<typeof taxReturnCardSchema>

export const whtSufferedSchema = z.object({
  items: z.array(
    z.object({
      id: idSchema,
      date: calendarDateSchema,
      // "Halden Logistics Ltd · PH/2611/0251"
      words: z.string(),
      hotelName: z.string(),
      amount: z.string(),
      // The credit note number, or null while awaited.
      certificate: z.string().nullable(),
    }),
  ),
  total: z.string(),
  // WHT still awaiting a credit note for the company, any month.
  awaited: z.string(),
})
export type WhtSuffered = z.infer<typeof whtSufferedSchema>

export const taxMonthViewSchema = z.object({
  companies: z.array(z.object({ id: idSchema, name: z.string() })),
  company: z.object({ id: idSchema, name: z.string(), latestDate: calendarDateSchema }),
  month: z.string(),
  // The latest month there is: the company's latest business date's.
  latestMonth: z.string(),
  // Ends before the company's opening balances: nothing in Vento for it.
  preGoLive: z.boolean(),
  returns: z.array(taxReturnCardSchema),
  suffered: whtSufferedSchema,
  banks: z.array(z.object({ id: idSchema, label: z.string() })),
  can: z.object({ remit: z.boolean(), verify: z.boolean() }),
})
export type TaxMonthView = z.infer<typeof taxMonthViewSchema>

export const taxSourceLineSchema = z.object({
  journalId: idSchema,
  journalNumber: z.string(),
  date: calendarDateSchema,
  // "Night audit", "Supplier bill", "Manual"
  source: z.string(),
  words: z.string(),
  hotelName: z.string().nullable(),
  amount: z.string(),
})
export type TaxSourceLine = z.infer<typeof taxSourceLineSchema>

export const taxLinesSchema = z.object({
  label: z.string(),
  items: z.array(taxSourceLineSchema),
  total: z.string(),
})
export type TaxLines = z.infer<typeof taxLinesSchema>

// --- Inputs --------------------------------------------------------------------------------------

const reason = z
  .string()
  .trim()
  .min(TAX_REASON_MIN, 'Add a reason.')
  .max(200, 'Use 200 characters or fewer')
const key = { idempotencyKey: z.uuidv7() }
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick a month')
const pin = z.string().regex(/^\d{4,6}$/, 'Enter your PIN')
const amount = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter an amount, up to 2 decimals')

export const taxMonthInputSchema = z.object({
  entityId: idSchema.optional(),
  month: month.optional(),
})

export const taxLinesInputSchema = z.object({
  entityId: idSchema,
  month,
  key: returnKeySchema,
  side: z.enum(['output', 'input']).default('output'),
})

export const fileReturnSchema = z.object({
  ...key,
  entityId: idSchema,
  month,
  key: returnKeySchema,
  reference: z.string().trim().max(60, 'Use 60 characters or fewer').optional(),
  // Only for a month before go-live: what the old system says is to pay.
  amount: amount.optional(),
  pin,
})
export type FileReturnInput = z.input<typeof fileReturnSchema>

export const unfileReturnSchema = z.object({ ...key, returnId: idSchema, reason })
export type UnfileReturnInput = z.input<typeof unfileReturnSchema>

export const receiptFileSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
  data: z.string().min(16).max(7_200_000),
})

export const recordTaxPaymentSchema = z.object({
  ...key,
  returnId: idSchema,
  amount: amount.refine((v) => dec(v).greaterThan(0), 'Enter an amount above ₦0.00'),
  paidOn: calendarDateSchema,
  bankAccountId: idSchema,
  receiptNumber: z
    .string()
    .trim()
    .min(1, 'Enter the receipt number')
    .max(60, 'Use 60 characters or fewer'),
  receipt: receiptFileSchema.optional(),
  pin,
})
export type RecordTaxPaymentInput = z.input<typeof recordTaxPaymentSchema>

export const reverseTaxPaymentSchema = z.object({ ...key, paymentId: idSchema, reason })
export type ReverseTaxPaymentInput = z.input<typeof reverseTaxPaymentSchema>

export const verifyDueRuleSchema = z.object({
  ruleId: idSchema,
  source: z.string().trim().min(3, 'Name the act, law or notice, and the section').max(300),
})
export type VerifyDueRuleInput = z.input<typeof verifyDueRuleSchema>

// Verify a WHT rule (category × payee type) the way due days are verified.
export const verifyWhtRuleSchema = z.object({
  ruleId: idSchema,
  source: z.string().trim().min(3, 'Name the act, regulation or notice, and the section').max(300),
})
export type VerifyWhtRuleInput = z.input<typeof verifyWhtRuleSchema>
