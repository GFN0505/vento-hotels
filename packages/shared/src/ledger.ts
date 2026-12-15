// The ledger (spec: docs/specs/stage-5-chart-of-accounts.md): accounts, the hotel chart Vento seeds
// for each company, what each charge code, tax and payment posts to by default, journals and months.
// Everything here is per company (entity); the API checks the rules again, these drive the forms.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import type { ChargeCode } from './folios.ts'
import { dec, formatMoney, toAmount } from './money.ts'
import { formatRateDate } from './rates.ts'

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]
export const accountTypeSchema = z.enum(ACCOUNT_TYPES)
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  asset: 'Asset',
  liability: 'Liability',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expense',
}
// Group headings on the chart, in the order a trial balance reads.
export const ACCOUNT_TYPE_GROUPS: Record<AccountType, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expense: 'Costs and expenses',
}

// USALI-style departments (docs/DOMAIN.md "Department"): revenue and cost centres.
export const LEDGER_DEPARTMENTS = [
  'rooms',
  'food',
  'beverage',
  'events',
  'laundry',
  'spa',
  'other_operated',
  'admin',
  'sales_marketing',
  'maintenance',
  'utilities',
] as const
export type LedgerDepartment = (typeof LEDGER_DEPARTMENTS)[number]
export const ledgerDepartmentSchema = z.enum(LEDGER_DEPARTMENTS)
export const LEDGER_DEPARTMENT_LABELS: Record<LedgerDepartment, string> = {
  rooms: 'Rooms',
  food: 'Food',
  beverage: 'Beverage',
  events: 'Events',
  laundry: 'Laundry',
  spa: 'Spa',
  other_operated: 'Other operated',
  admin: 'Administration',
  sales_marketing: 'Sales and marketing',
  maintenance: 'Maintenance',
  utilities: 'Utilities',
}

// Accounts the ledger itself relies on: never archived or retyped.
export const ACCOUNT_ROLES = [
  'suspense',
  'guest_ledger',
  'city_ledger_control',
  'deposits_control',
  'retained_earnings',
] as const
export type AccountRole = (typeof ACCOUNT_ROLES)[number]
export const ACCOUNT_ROLE_LABELS: Record<AccountRole, string> = {
  suspense: 'Suspense',
  guest_ledger: 'Guest ledger',
  city_ledger_control: 'City ledger control',
  deposits_control: 'Deposits control',
  retained_earnings: 'Retained earnings',
}

export type ChartAccount = {
  number: string
  name: string
  type: AccountType
  department?: LedgerDepartment
  role?: AccountRole
}

const a = (
  number: string,
  name: string,
  type: AccountType,
  department?: LedgerDepartment,
  role?: AccountRole,
): ChartAccount => ({
  number,
  name,
  type,
  ...(department ? { department } : {}),
  ...(role ? { role } : {}),
})

// Vento's hotel chart (plan ⚑ 1): numbered by type, following USALI departments. Each company gets
// a copy it can rename, extend and archive. 6420 is left free for the walkthrough's generator line.
export const HOTEL_CHART: readonly ChartAccount[] = [
  a('1010', 'Cash on hand', 'asset'),
  a('1020', 'Petty cash', 'asset'),
  a('1110', 'Bank accounts', 'asset'),
  a('1130', 'Bank transfers clearing', 'asset'),
  a('1140', 'Card terminals clearing', 'asset'),
  a('1150', 'Paystack clearing', 'asset'),
  a('1210', 'Guest ledger', 'asset', undefined, 'guest_ledger'),
  a('1220', 'City ledger', 'asset', undefined, 'city_ledger_control'),
  a('1230', 'Staff advances', 'asset'),
  a('1240', 'WHT receivable', 'asset'),
  a('1250', 'VAT input', 'asset'),
  a('1260', 'Prepayments', 'asset'),
  a('1310', 'Stock · food', 'asset', 'food'),
  a('1320', 'Stock · beverage', 'asset', 'beverage'),
  a('1330', 'Stock · guest supplies', 'asset', 'rooms'),
  a('1340', 'Stock · diesel and fuel', 'asset', 'utilities'),
  a('1510', 'Land and buildings', 'asset'),
  a('1520', 'Furniture, fittings and equipment', 'asset'),
  a('1530', 'Motor vehicles', 'asset'),
  a('1540', 'Generators and plant', 'asset'),
  a('1550', 'Computer equipment', 'asset'),
  a('1590', 'Accumulated depreciation', 'asset'),
  a('2010', 'Trade payables', 'liability'),
  a('2020', 'Accrued expenses', 'liability'),
  // Stage 5 brick 10: deliveries received against a purchase order whose supplier bill isn't in.
  a('2030', 'Goods received not invoiced', 'liability'),
  a('2110', 'WHT payable', 'liability'),
  a('2120', 'PAYE payable', 'liability'),
  a('2130', 'Pension payable', 'liability'),
  a('2140', 'NHF payable', 'liability'),
  // Stage 5 brick 13: the payroll run's other payables.
  a('2150', 'NSITF payable', 'liability'),
  a('2160', 'ITF payable', 'liability'),
  a('2170', 'Net pay payable', 'liability'),
  a('2180', 'Other payroll deductions', 'liability'),
  a('2210', 'Guest deposits', 'liability', undefined, 'deposits_control'),
  a('2310', 'Service charge payable', 'liability'),
  a('2320', 'VAT output', 'liability'),
  a('2330', 'Consumption tax payable', 'liability'),
  a('2410', 'Loans and borrowings', 'liability'),
  a('2420', 'Due to related companies', 'liability'),
  a('2990', 'Suspense', 'liability', undefined, 'suspense'),
  a('3010', 'Share capital', 'equity'),
  a('3020', 'Retained earnings', 'equity', undefined, 'retained_earnings'),
  // Stage 5 brick 6: the other side of supplier bills brought in as opening balances.
  a('3030', 'Opening balance equity', 'equity'),
  a('4010', 'Room revenue', 'income', 'rooms'),
  a('4020', 'Early check-in and late check-out', 'income', 'rooms'),
  a('4030', 'No-show and cancellation revenue', 'income', 'rooms'),
  a('4110', 'Food revenue', 'income', 'food'),
  a('4120', 'Beverage revenue', 'income', 'beverage'),
  a('4130', 'Minibar revenue', 'income', 'beverage'),
  a('4210', 'Laundry revenue', 'income', 'laundry'),
  a('4310', 'Transport revenue', 'income', 'other_operated'),
  a('4320', 'Damage and loss recoveries', 'income', 'other_operated'),
  a('4390', 'Other operated revenue', 'income', 'other_operated'),
  a('4910', 'Sundry income', 'income'),
  a('5110', 'Cost of food', 'expense', 'food'),
  a('5120', 'Cost of beverage', 'expense', 'beverage'),
  a('5210', 'Guest supplies', 'expense', 'rooms'),
  a('5220', 'Laundry costs', 'expense', 'laundry'),
  a('5230', 'Commission', 'expense', 'rooms'),
  a('6010', 'Salaries and wages', 'expense', 'admin'),
  a('6020', 'Employer pension', 'expense', 'admin'),
  a('6030', 'Staff welfare and training', 'expense', 'admin'),
  // Stage 5 brick 13: the employer's NSITF and ITF on the payroll.
  a('6040', 'NSITF and ITF', 'expense', 'admin'),
  a('6110', 'Administration and general', 'expense', 'admin'),
  a('6120', 'Professional fees', 'expense', 'admin'),
  a('6130', 'Bank charges', 'expense', 'admin'),
  a('6140', 'Insurance', 'expense', 'admin'),
  a('6150', 'Security', 'expense', 'admin'),
  // Stage 5 brick 6: petty cash count differences.
  a('6160', 'Cash over and short', 'expense', 'admin'),
  a('6210', 'Sales and marketing', 'expense', 'sales_marketing'),
  a('6310', 'Repairs and maintenance', 'expense', 'maintenance'),
  a('6410', 'Electricity', 'expense', 'utilities'),
  a('6430', 'Diesel', 'expense', 'utilities'),
  a('6440', 'Water', 'expense', 'utilities'),
  a('7010', 'Depreciation', 'expense'),
  a('7020', 'Interest and finance charges', 'expense'),
  a('7030', 'Rent and rates', 'expense'),
]

// --- Mapping --------------------------------------------------------------------------------------

export const MAPPING_KINDS = [
  'charge_code',
  'tax',
  'payment_method',
  'bank_account',
  'pos_terminal',
  'city_ledger',
  'deposits',
  // Stage 5 brick 3: WHT companies deduct from city ledger invoices.
  'wht_receivable',
  // Stage 5 brick 6: supplier bills, their payments and petty cash.
  'accounts_payable',
  'input_vat',
  'wht_payable',
  'cash_over_short',
  'opening_equity',
  // Stage 5 brick 7: the fees inside card terminal and Paystack settlements.
  'card_fees',
  // Stage 5 brick 9: each stock category's stock account and cost account.
  'stock',
  'stock_cost',
  // Stage 5 brick 10: goods received not invoiced, cleared by the bill against the receipt.
  'grni',
  // Stage 5 brick 13: the payroll run's costs (salaries, employer pension, NSITF, ITF) and payables
  // (PAYE, pension, NHF, NSITF, ITF, other deductions, net pay).
  'payroll_cost',
  'payroll_payable',
] as const
export type MappingKind = (typeof MAPPING_KINDS)[number]
export const mappingKindSchema = z.enum(MAPPING_KINDS)
export const MAPPING_KIND_LABELS: Record<MappingKind, string> = {
  charge_code: 'Charge codes',
  tax: 'Taxes and service charge',
  payment_method: 'Payment methods',
  bank_account: 'Bank accounts',
  pos_terminal: 'POS terminals',
  city_ledger: 'City ledger',
  deposits: 'Guest deposits',
  wht_receivable: 'WHT receivable',
  accounts_payable: 'Accounts payable',
  input_vat: 'Input VAT',
  wht_payable: 'WHT payable',
  cash_over_short: 'Cash over and short',
  opening_equity: 'Opening balance equity',
  card_fees: 'Card fees',
  stock: 'Stock',
  stock_cost: 'Stock cost',
  grni: 'Goods received not invoiced',
  payroll_cost: 'Payroll costs',
  payroll_payable: 'Payroll payables',
}
// What type a mapped account must be (a tax to a liability, a payment to an asset).
export const MAPPING_ACCOUNT_TYPE: Record<MappingKind, AccountType> = {
  charge_code: 'income',
  tax: 'liability',
  payment_method: 'asset',
  bank_account: 'asset',
  pos_terminal: 'asset',
  city_ledger: 'asset',
  deposits: 'liability',
  wht_receivable: 'asset',
  accounts_payable: 'liability',
  input_vat: 'asset',
  wht_payable: 'liability',
  cash_over_short: 'expense',
  opening_equity: 'equity',
  card_fees: 'expense',
  stock: 'asset',
  stock_cost: 'expense',
  grni: 'liability',
  payroll_cost: 'expense',
  payroll_payable: 'liability',
}

// The payment methods mapped per hotel: what the desk and Paystack take.
export const MAPPED_PAYMENT_METHODS = ['cash', 'bank_transfer', 'pos_terminal', 'paystack'] as const
export type MappedPaymentMethod = (typeof MAPPED_PAYMENT_METHODS)[number]
export const MAPPED_PAYMENT_METHOD_LABELS: Record<MappedPaymentMethod, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  pos_terminal: 'POS terminal',
  paystack: 'Paystack',
}

// The seeded chart's account for each item, by number ("prefilled from the seeded chart").
export const DEFAULT_CHARGE_ACCOUNTS: Record<ChargeCode, string> = {
  laundry: '4210',
  minibar: '4130',
  food_drinks: '4110',
  early_check_in: '4020',
  late_check_out: '4020',
  extra_bed: '4010',
  airport_transfer: '4310',
  damage: '4320',
  other: '4390',
  room_night: '4010',
  meal_allocation: '4110',
  cancellation_penalty: '4030',
  deposit_forfeited: '4030',
  pos_food: '4110',
  pos_drinks: '4120',
}
export const DEFAULT_TAX_ACCOUNTS = {
  vat: '2320',
  state_tax: '2330',
  service_charge: '2310',
} as const
export const DEFAULT_PAYMENT_ACCOUNTS: Record<MappedPaymentMethod, string> = {
  cash: '1010',
  bank_transfer: '1130',
  pos_terminal: '1140',
  paystack: '1150',
}
export const DEFAULT_BANK_ACCOUNT = '1110'

// Stage 5 brick 13: what a payroll run posts to, by key, until the company maps it elsewhere.
export const PAYROLL_COST_KEYS = ['salaries', 'pension_employer', 'nsitf', 'itf'] as const
export type PayrollCostKey = (typeof PAYROLL_COST_KEYS)[number]
export const PAYROLL_PAYABLE_KEYS = [
  'paye',
  'pension',
  'nhf',
  'nsitf',
  'itf',
  'other_deductions',
  'net_pay',
] as const
export type PayrollPayableKey = (typeof PAYROLL_PAYABLE_KEYS)[number]
export const PAYROLL_COST_LABELS: Record<PayrollCostKey, string> = {
  salaries: 'Salaries and wages',
  pension_employer: 'Employer pension',
  nsitf: 'NSITF',
  itf: 'ITF',
}
export const PAYROLL_PAYABLE_LABELS: Record<PayrollPayableKey, string> = {
  paye: 'PAYE payable',
  pension: 'Pension payable',
  nhf: 'NHF payable',
  nsitf: 'NSITF payable',
  itf: 'ITF payable',
  other_deductions: 'Other payroll deductions',
  net_pay: 'Net pay payable',
}
export const DEFAULT_PAYROLL_COST_ACCOUNTS: Record<PayrollCostKey, string> = {
  salaries: '6010',
  pension_employer: '6020',
  nsitf: '6040',
  itf: '6040',
}
export const DEFAULT_PAYROLL_PAYABLE_ACCOUNTS: Record<PayrollPayableKey, string> = {
  paye: '2120',
  pension: '2130',
  nhf: '2140',
  nsitf: '2150',
  itf: '2160',
  other_deductions: '2180',
  net_pay: '2170',
}
export const DEFAULT_TERMINAL_ACCOUNT = '1140'
export const DEFAULT_CONTROL_ACCOUNTS = {
  city_ledger: '1220',
  deposits: '2210',
  wht_receivable: '1240',
  // Stage 5 brick 6.
  accounts_payable: '2010',
  input_vat: '1250',
  wht_payable: '2110',
  cash_over_short: '6160',
  opening_equity: '3030',
  // Stage 5 brick 7: card fees post to Bank charges unless the company maps them elsewhere.
  card_fees: '6130',
  // Stage 5 brick 10.
  grni: '2030',
} as const
// The payables controls (Stage 5 brick 6), mapped once like WHT receivable.
export const PAYABLES_CONTROLS = [
  'accounts_payable',
  'input_vat',
  'wht_payable',
  'cash_over_short',
  'opening_equity',
  // Stage 5 brick 10: goods received not invoiced.
  'grni',
] as const
export type PayablesControl = (typeof PAYABLES_CONTROLS)[number]

// --- Journals -------------------------------------------------------------------------------------

// Stage 5 brick 2: `night_audit`, one per hotel per closed business date, posted by a job.
// Stage 5 brick 6: `bill` (an approved supplier bill), `bill_payment` and `petty_cash`, one journal
// per event, posted by Vento from the document; reversed from the document, never by hand.
export const JOURNAL_SOURCES = [
  'manual',
  'opening',
  'reversal',
  'night_audit',
  'bill',
  'bill_payment',
  'petty_cash',
  // Stage 5 brick 7: a bank charge posted from a statement line, and a card terminal or Paystack
  // settlement moving its money from the clearing account into the bank (with the card fee).
  'bank_charge',
  'card_settlement',
  // Stage 5 brick 8: a tax remittance recorded on a filed return (Dr the tax payable, Cr the bank).
  'tax_remittance',
  // Stage 5 brick 9: a stock count's difference (shortage Dr cost, Cr stock; overage the reverse).
  'stock_count',
  // An opening city ledger invoice added after the company's ledger opening balances (Dr city
  // ledger, Cr opening balance equity): the trial balance didn't count it.
  'opening_invoice',
  // Stage 5 brick 10: a goods received note (Dr the category's stock account, Cr goods received not
  // invoiced), with any revaluation of stock already issued below zero.
  'goods_receipt',
  // Stage 5 brick 11: an issue on a requisition (Dr the category's cost account by the requesting
  // department, Cr its stock account), and a transfer between hotels on Send (the stock account by
  // the receiving hotel against the sending one) or its shortfall on Receive.
  'stock_issue',
  'stock_transfer',
  // Stage 5 brick 13: an approved payroll run (Dr salaries and employer costs by hotel and
  // department, Cr each payable and net pay), and its payment (Dr net pay payable, Cr the bank).
  'payroll',
  'payroll_payment',
] as const
export type JournalSource = (typeof JOURNAL_SOURCES)[number]
export const journalSourceSchema = z.enum(JOURNAL_SOURCES)
export const JOURNAL_SOURCE_LABELS: Record<JournalSource, string> = {
  manual: 'Manual',
  opening: 'Opening balances',
  reversal: 'Reversal',
  night_audit: 'Night audit',
  bill: 'Supplier bill',
  bill_payment: 'Bill payment',
  petty_cash: 'Petty cash',
  bank_charge: 'Bank charge',
  card_settlement: 'Card settlement',
  tax_remittance: 'Tax payment',
  stock_count: 'Stock count',
  opening_invoice: 'Opening invoice',
  goods_receipt: 'Goods received',
  stock_issue: 'Stock issued',
  stock_transfer: 'Stock transfer',
  payroll: 'Payroll',
  payroll_payment: 'Payroll payment',
}

// Rejected sends a journal back to draft (with the approver's comment); discarded is a draft's end.
export const JOURNAL_STATUSES = ['draft', 'pending_approval', 'posted', 'discarded'] as const
export type JournalStatus = (typeof JOURNAL_STATUSES)[number]
export const journalStatusSchema = z.enum(JOURNAL_STATUSES)
export const JOURNAL_STATUS_LABELS: Record<JournalStatus, string> = {
  draft: 'Draft',
  pending_approval: 'Needs approval',
  posted: 'Posted',
  discarded: 'Discarded',
}

// A manual journal waits this long for its approver: month-end work, not a desk's 30 minutes.
export const JOURNAL_APPROVAL_DAYS = 30

export const JOURNAL_MEMO_MAX = 200
export const JOURNAL_LINES_MAX = 100
export const LEDGER_REASON_MIN = 3

const accountNumberField = z
  .string()
  .trim()
  .regex(/^\d{4}$/, 'Use a 4-digit account number')
const accountNameField = z
  .string()
  .trim()
  .min(2, 'Use at least 2 characters')
  .max(80, 'Use 80 characters or fewer')

export const ledgerAccountFieldsSchema = z.object({
  number: accountNumberField,
  name: accountNameField,
  type: accountTypeSchema,
  department: ledgerDepartmentSchema.nullable(),
})
export type LedgerAccountFields = z.input<typeof ledgerAccountFieldsSchema>

// A positive amount with up to 2 decimals, or empty for the other side.
const sideAmount = z
  .string()
  .trim()
  .regex(/^(\d{1,12}(\.\d{1,2})?)?$/, 'Enter an amount with up to 2 decimal places')

export const journalLineInputSchema = z
  .object({
    accountId: z.uuidv7({ message: 'Choose an account' }),
    propertyId: z.uuidv7().nullable(),
    department: ledgerDepartmentSchema.nullable(),
    debit: sideAmount,
    credit: sideAmount,
    memo: z.string().trim().max(JOURNAL_MEMO_MAX, 'Use 200 characters or fewer').nullable(),
  })
  .superRefine((line, ctx) => {
    const debit = line.debit === '' ? null : dec(line.debit)
    const credit = line.credit === '' ? null : dec(line.credit)
    const positive = [debit, credit].filter((v) => v?.greaterThan(0))
    if (positive.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['debit'],
        message: 'Enter a debit or a credit, not both',
      })
    }
  })
export type JournalLineInput = z.input<typeof journalLineInputSchema>

export const journalDraftSchema = z.object({
  date: calendarDateSchema,
  memo: z
    .string()
    .trim()
    .min(3, 'Say what the journal is for')
    .max(JOURNAL_MEMO_MAX, 'Use 200 characters or fewer'),
  lines: z
    .array(journalLineInputSchema)
    .min(2, 'A journal needs at least two lines')
    .max(JOURNAL_LINES_MAX, `Use ${JOURNAL_LINES_MAX} lines or fewer`),
})
export type JournalDraftInput = z.input<typeof journalDraftSchema>

// Totals of typed lines: what the New journal footer shows.
export function journalTotals(lines: readonly { debit: string; credit: string }[]) {
  let debit = dec('0')
  let credit = dec('0')
  for (const line of lines) {
    if (/^\d+(\.\d+)?$/.test(line.debit.trim())) debit = debit.plus(line.debit.trim())
    if (/^\d+(\.\d+)?$/.test(line.credit.trim())) credit = credit.plus(line.credit.trim())
  }
  return {
    debit: toAmount(debit),
    credit: toAmount(credit),
    difference: toAmount(debit.minus(credit).abs()),
    balanced: debit.equals(credit) && debit.greaterThan(0),
  }
}

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "Debits and credits differ by ₦1,000.00."
export const unbalancedWords = (difference: string) =>
  `Debits and credits differ by ${naira(difference)}.`

// JE-KHL-26-11-0001: the company's invoice prefix, the date's year and month, the month's number.
export function journalNumber(prefix: string, date: string, n: number): string {
  return `JE-${prefix}-${date.slice(2, 4)}-${date.slice(5, 7)}-${String(n).padStart(4, '0')}`
}

// --- Months ---------------------------------------------------------------------------------------

export const PERIOD_STATUSES = ['open', 'locked'] as const
export type PeriodStatus = (typeof PERIOD_STATUSES)[number]

// A month as YYYY-MM.
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick a month')
export const monthOf = (date: string) => date.slice(0, 7)
export const monthFirstDay = (month: string) => `${month}-01`
export function monthLastDay(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${month}-${String(last).padStart(2, '0')}`
}
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const total = y * 12 + (m - 1) + n
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
// "November 2026", or "November" without the year.
export function monthLabel(month: string, withYear = true): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const name = MONTH_NAMES[m - 1] ?? month
  return withYear ? `${name} ${y}` : name
}
// "November 2026 is locked. Ask the owner to reopen it."
export const lockedWords = (month: string) =>
  `${monthLabel(month)} is locked. Ask the owner to reopen it.`

export const ledgerDateLabel = (date: string) => formatRateDate(date, true)

// --- Night audit journals (Stage 5 brick 2) -------------------------------------------------------

// "Kora Victoria Island · day close 25 Nov 2026": a night audit journal's memo.
export const dayCloseMemo = (hotelName: string, businessDate: string) =>
  `${hotelName} · day close ${ledgerDateLabel(businessDate)}`

// The Ledger page's banner (spec: "Suspense banner"): "₦84,000.00 in suspense · map 2 charge
// codes". Items are counted as charge codes when every one is; otherwise as items. With nothing
// left to map, the balance waits for a manual journal.
export function suspenseWords(balance: string, items: number, chargeCodesOnly: boolean): string {
  const amount = naira(toAmount(dec(balance).abs()))
  if (items === 0) return `${amount} in suspense · everything is mapped, move it with a journal`
  const noun = chargeCodesOnly
    ? items === 1
      ? 'charge code'
      : 'charge codes'
    : items === 1
      ? 'item'
      : 'items'
  return `${amount} in suspense · map ${items} ${noun}`
}

// "Nothing posted for November 2026 yet.": an empty P&L.
export const nothingPostedWords = (month: string) => `Nothing posted for ${monthLabel(month)} yet.`
