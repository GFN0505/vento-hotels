// Suppliers, bills and expenses (spec: docs/specs/stage-5-suppliers-bills.md): the group's
// suppliers, each hotel's supplier bills with their approval and payments, and each hotel's petty
// cash. Vento records payments made at the bank; it never moves money (plan ⚑ 12). The API checks
// every rule again; these drive the forms and the words.
import { z } from 'zod'
import { normalizeRcNumber, normalizeTin } from './company-ids.ts'
import { addDays, calendarDateSchema } from './dates.ts'
import { emailField, phoneField } from './guests.ts'
import { idSchema } from './ids.ts'
import { ledgerDepartmentSchema } from './ledger.ts'
import { amountSchema, dec, formatMoney, toAmount } from './money.ts'
import { formatRateDate } from './rates.ts'
import { WORK_ORDER_PHOTO_TYPES } from './work-orders.ts'

// --- WHT -------------------------------------------------------------------------------------------

// The payment categories of the WHT rules (plan ⚑ 5). Rates are dated configuration, never code:
// `wht_rule_templates` (seeded by migration, To verify) copied into each group's `wht_rules`.
export const WHT_CATEGORIES = [
  'supply_of_goods',
  'construction',
  'contracts',
  'professional_services',
  'commission',
  'rent',
  'other_services',
  'none',
] as const
export type WhtCategory = (typeof WHT_CATEGORIES)[number]
export const whtCategorySchema = z.enum(WHT_CATEGORIES, 'Choose the WHT category')
export const WHT_CATEGORY_LABELS: Record<WhtCategory, string> = {
  supply_of_goods: 'Supply of goods',
  construction: 'Building and construction',
  contracts: 'Other contracts and construction work',
  professional_services: 'Consultancy, professional and management fees',
  commission: 'Commission',
  rent: 'Rent and hire',
  other_services: 'Other services',
  none: 'No WHT',
}

export const PAYEE_TYPES = ['company', 'individual'] as const
export type PayeeType = (typeof PAYEE_TYPES)[number]
export const payeeTypeSchema = z.enum(PAYEE_TYPES, 'Choose company or individual')
export const PAYEE_TYPE_LABELS: Record<PayeeType, string> = {
  company: 'Company',
  individual: 'Individual',
}

// "5%", "2.5%": a rate stored as numeric(7,4) without trailing zeros.
export const formatRate = (rate: string) => `${dec(rate).toString()}%`

// WHT = gross × rate, rounded once, half-up.
export const whtOf = (gross: string, ratePercent: string) =>
  toAmount(dec(gross).times(ratePercent).dividedBy(100))

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "WHT ₦17,000.00 (2%, supply of goods) · Net paid ₦833,000.00"
export function whtLine(fact: {
  wht: string
  rate: string
  category: WhtCategory
  net: string
}): string {
  const what = WHT_CATEGORY_LABELS[fact.category].toLowerCase()
  return `WHT ${naira(fact.wht)} (${formatRate(fact.rate)}, ${what}) · Net paid ${naira(fact.net)}`
}

export const WHT_TO_VERIFY = 'WHT rate to verify'

// --- Suppliers -------------------------------------------------------------------------------------

export const SUPPLIER_NAME_MAX = 120
export const PAYABLES_REASON_MIN = 3

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((value) => (value === '' ? undefined : value))

const optionalTin = z
  .string()
  .trim()
  .max(20)
  .transform((value, ctx) => {
    if (value === '') return undefined
    const tin = normalizeTin(value)
    if (!tin) {
      ctx.addIssue({ code: 'custom', message: 'Use 8 to 14 digits, like 21847390-0001' })
      return z.NEVER
    }
    return tin
  })

const optionalRc = z
  .string()
  .trim()
  .max(20)
  .transform((value, ctx) => {
    if (value === '') return undefined
    const rc = normalizeRcNumber(value)
    if (!rc) {
      ctx.addIssue({ code: 'custom', message: 'Use a CAC number like RC 1184402 or BN 3456789' })
      return z.NEVER
    }
    return rc
  })

const optionalAccountNumber = z
  .string()
  .transform((value) => value.replace(/[\s-]/g, ''))
  .refine((value) => value === '' || /^\d{10}$/.test(value), 'Enter the 10-digit account number.')
  .transform((value) => (value === '' ? undefined : value))

export const supplierNameSchema = z
  .string()
  .trim()
  .min(2, 'Enter the supplier name')
  .max(SUPPLIER_NAME_MAX, 'Use 120 characters or fewer')

export const payablesReasonSchema = z
  .string()
  .trim()
  .min(PAYABLES_REASON_MIN, 'Give a reason in a few words')
  .max(200, 'Use 200 characters or fewer')

const supplierShape = {
  name: supplierNameSchema,
  tin: optionalTin.optional(),
  rcNumber: optionalRc.optional(),
  contactName: optionalText(80, 'Use 80 characters or fewer').optional(),
  phone: phoneField.optional(),
  email: emailField.optional(),
  address: optionalText(200, 'Use 200 characters or fewer').optional(),
  bankName: optionalText(60, 'Keep the bank name under 60 characters').optional(),
  accountNumber: optionalAccountNumber.optional(),
  accountName: optionalText(120, 'Keep the account name under 120 characters').optional(),
  whtCategory: whtCategorySchema,
  payeeType: payeeTypeSchema,
}

// The bank details come together or not at all. On an edit the account number may be left blank
// to keep the one on file (the form never holds it); the API checks there is one.
const bankComplete =
  (accountNeeded: boolean) =>
  (
    v: {
      bankName?: string | undefined
      accountNumber?: string | undefined
      accountName?: string | undefined
    },
    ctx: z.RefinementCtx,
  ): void => {
    const any = Boolean(v.bankName || v.accountNumber || v.accountName)
    if (!any) return
    if (!v.bankName) ctx.addIssue({ code: 'custom', path: ['bankName'], message: 'Enter the bank' })
    if (!v.accountNumber && accountNeeded) {
      ctx.addIssue({
        code: 'custom',
        path: ['accountNumber'],
        message: 'Enter the 10-digit account number.',
      })
    }
    if (!v.accountName) {
      ctx.addIssue({
        code: 'custom',
        path: ['accountName'],
        message: 'Enter the account name as the bank shows it',
      })
    }
  }

export const supplierFieldsSchema = z.object(supplierShape).superRefine(bankComplete(true))
// Edit: a blank phone or account number keeps the one on file (privacy gaps).
export const supplierEditSchema = z.object(supplierShape).superRefine(bankComplete(false))
export type SupplierFields = z.output<typeof supplierFieldsSchema>
export type SupplierFieldsInput = z.input<typeof supplierFieldsSchema>
export type SupplierEdit = z.output<typeof supplierEditSchema>

// --- Bills -----------------------------------------------------------------------------------------

export const BILL_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'part_paid',
  'paid',
  'void',
] as const
export type BillStatus = (typeof BILL_STATUSES)[number]
export const billStatusSchema = z.enum(BILL_STATUSES)
export const BILL_STATUS_LABELS: Record<BillStatus, string> = {
  draft: 'Draft',
  pending_approval: 'Waiting for approval',
  approved: 'Approved',
  part_paid: 'Part paid',
  paid: 'Paid',
  void: 'Void',
}
// Bills with money still owed on them.
export const OPEN_BILL_STATUSES: readonly BillStatus[] = ['approved', 'part_paid']

export const BILL_DUE_DAYS = 30
export const BILL_LINES_MAX = 20
export const INVOICE_NUMBER_MAX = 40

// Due = bill date + 30 days when not typed.
export const defaultDueDate = (billDate: string) => addDays(billDate, BILL_DUE_DAYS)

const positiveAmount = amountSchema.refine(
  (value) => dec(value).greaterThan(0),
  'Enter an amount above ₦0.00',
)
const notNegativeAmount = amountSchema.refine(
  (value) => dec(value).greaterThanOrEqualTo(0),
  "The amount can't be below ₦0.00",
)

export const billLineInputSchema = z.object({
  accountId: idSchema,
  department: ledgerDepartmentSchema.nullable().optional(),
  description: z
    .string()
    .trim()
    .min(2, 'Say what it was for')
    .max(120, 'Use 120 characters or fewer'),
  amount: positiveAmount,
})
export type BillLineInput = z.input<typeof billLineInputSchema>

// D43: a supplier's invoice number is the same whatever its capitals and spaces ("inv 2041" is
// INV2041), so a bill entered twice is caught before it's paid twice. The database index uses the
// same rule (lower, whitespace removed), with the same explicit whitespace class: \s would also
// strip Unicode spaces the database keeps.
export const invoiceNumberKey = (invoice: string): string =>
  invoice.replace(/[ \t\n\r\f\v]+/g, '').toLowerCase()

// Asked as the invoice number is typed: is it already on one of this supplier's bills?
export const billNumberCheckSchema = z.object({
  supplierId: idSchema,
  supplierInvoiceNumber: z.string().trim().min(1).max(INVOICE_NUMBER_MAX),
  // The draft being edited, which may keep its own number.
  billId: idSchema.optional(),
})
export type BillNumberCheckInput = z.input<typeof billNumberCheckSchema>

export const billFieldsSchema = z
  .object({
    supplierId: idSchema,
    propertyId: idSchema,
    supplierInvoiceNumber: z
      .string()
      .trim()
      .min(1, "Enter the supplier's invoice number")
      .max(INVOICE_NUMBER_MAX, 'Use 40 characters or fewer'),
    billDate: calendarDateSchema,
    dueDate: calendarDateSchema.optional(),
    lines: z
      .array(billLineInputSchema)
      .min(1, 'Add at least one line')
      .max(BILL_LINES_MAX, `Use ${BILL_LINES_MAX} lines or fewer`),
    inputVat: notNegativeAmount.optional(),
  })
  .refine((v) => !v.dueDate || v.dueDate >= v.billDate, {
    path: ['dueDate'],
    message: 'The due date is on or after the bill date',
  })
export type BillFields = z.output<typeof billFieldsSchema>
export type BillFieldsInput = z.input<typeof billFieldsSchema>

// Lines + VAT, rounded once.
export function billTotals(lines: readonly { amount: string }[], inputVat?: string | null) {
  const subtotal = lines.reduce((sum, l) => sum.plus(l.amount || '0'), dec('0'))
  const vat = dec(inputVat || '0')
  return {
    subtotal: toAmount(subtotal),
    inputVat: toAmount(vat),
    total: toAmount(subtotal.plus(vat)),
  }
}

// A bill against a goods received note (Stage 5 brick 10): one line per receipt line, filled with
// its received value and changed to what the supplier's invoice says.
export const receiptBillFieldsSchema = z
  .object({
    supplierInvoiceNumber: z
      .string()
      .trim()
      .min(1, "Enter the supplier's invoice number")
      .max(INVOICE_NUMBER_MAX, 'Use 40 characters or fewer'),
    billDate: calendarDateSchema,
    dueDate: calendarDateSchema.optional(),
    lines: z
      .array(z.object({ receiptLineId: idSchema, amount: notNegativeAmount }))
      .min(1, 'Add at least one line'),
    inputVat: notNegativeAmount.optional(),
  })
  .refine((v) => !v.dueDate || v.dueDate >= v.billDate, {
    path: ['dueDate'],
    message: 'The due date is on or after the bill date',
  })
export type ReceiptBillFieldsInput = z.input<typeof receiptBillFieldsSchema>

export const PAYMENT_SOURCES = ['bank', 'petty_cash'] as const
export type PaymentSource = (typeof PAYMENT_SOURCES)[number]
export const paymentSourceSchema = z.enum(PAYMENT_SOURCES)

// --- Petty cash -----------------------------------------------------------------------------------

export const PETTY_CASH_ENTRY_KINDS = [
  'top_up',
  'expense',
  'bill_payment',
  'bill_payment_reversed',
  'count',
] as const
export type PettyCashEntryKind = (typeof PETTY_CASH_ENTRY_KINDS)[number]
export const PETTY_CASH_ENTRY_LABELS: Record<PettyCashEntryKind, string> = {
  top_up: 'Top up',
  expense: 'Expense',
  bill_payment: 'Bill paid',
  bill_payment_reversed: 'Bill payment reversed',
  count: 'Count',
}

export const receiptPhotoSchema = z.object({
  contentType: z.enum(WORK_ORDER_PHOTO_TYPES),
  data: z.string().min(16).max(7_200_000),
})

// "Counted ₦95,500.00 · Expected ₦96,000.00 · Short ₦500.00" (over, or "No difference").
export function countWords(fact: { counted: string; expected: string }): string {
  const difference = dec(fact.counted).minus(fact.expected)
  const tail = difference.isZero()
    ? 'No difference'
    : difference.lessThan(0)
      ? `Short ${naira(toAmount(difference.abs()))}`
      : `Over ${naira(toAmount(difference))}`
  return `Counted ${naira(fact.counted)} · Expected ${naira(fact.expected)} · ${tail}`
}

// --- What we owe ------------------------------------------------------------------------------------

export const AGEING_BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90'] as const
export type AgeingBucket = (typeof AGEING_BUCKETS)[number]
export const AGEING_BUCKET_LABELS: Record<AgeingBucket, string> = {
  current: 'Not yet due',
  d1_30: '1–30 days',
  d31_60: '31–60 days',
  d61_90: '61–90 days',
  d90: 'Over 90 days',
}

// Days past due as of a date → its bucket (due on the date itself is not yet past due).
export function ageingBucket(dueDate: string, asOf: string): AgeingBucket {
  const days = Math.round(
    (Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000,
  )
  if (days <= 0) return 'current'
  if (days <= 30) return 'd1_30'
  if (days <= 60) return 'd31_60'
  if (days <= 90) return 'd61_90'
  return 'd90'
}

// "Due 12 Jan", "Due today", "3 days overdue".
export function billDueWords(dueDate: string, today: string): string {
  if (dueDate === today) return 'Due today'
  if (dueDate > today)
    return `Due ${formatRateDate(dueDate, dueDate.slice(0, 4) !== today.slice(0, 4))}`
  const days = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000,
  )
  return `${days} ${days === 1 ? 'day' : 'days'} overdue`
}
