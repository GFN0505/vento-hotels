// Employees (spec: docs/specs/stage-5-employees.md): every person on a company's payroll, member or
// not, with their hotels, department, job, pay, bank, pension and tax details and this year's pay
// and tax so far; the group's pay components; and the statutory pay rules, dated and To verify until
// checked. Pay and bank details travel only to `employee.pay_view` (the API leaves them out for
// everyone else). The API checks every rule again; these drive the forms and the words.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { emailField, phoneField } from './guests.ts'
import { idSchema } from './ids.ts'
import {
  LEDGER_DEPARTMENT_LABELS,
  type LedgerDepartment,
  ledgerDepartmentSchema,
} from './ledger.ts'
import { NIGERIAN_STATES } from './locale.ts'
import { dec, formatMoney, toAmount } from './money.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'
import { formatRateDate } from './rates.ts'

// --- Words and small values -------------------------------------------------------------------------

export const ENGAGEMENTS = ['salaried', 'casual'] as const
export type Engagement = (typeof ENGAGEMENTS)[number]
export const engagementSchema = z.enum(ENGAGEMENTS, 'Choose Salaried or Casual')
export const ENGAGEMENT_LABELS: Record<Engagement, string> = {
  salaried: 'Salaried',
  casual: 'Casual',
}

export const EMPLOYEE_STATUSES = ['active', 'left'] as const
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number]

// An employee's department is one of DOMAIN's departments (the ledger's USALI list), so payroll
// (brick 13) posts salaries by department without a mapping.
export const employeeDepartmentSchema = ledgerDepartmentSchema
export const departmentLabel = (d: LedgerDepartment): string => LEDGER_DEPARTMENT_LABELS[d]

export const EMPLOYEE_REASON_MIN = 3

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "••••4471": the last 4 digits only, for screens without `employee.pay_view`, audit events and the
// owner's report.
export function maskTail(value: string): string {
  const clean = value.replace(/\s/g, '')
  return `••••${clean.slice(-4)}`
}

// "GTBank ••••2210"
export const bankWords = (bankName: string, last4: string) => `${bankName} ••••${last4}`

// "Casual · ₦8,000.00 a day"
export const casualWords = (dailyRate: string) => `Casual · ${naira(dailyRate)} a day`

// "Left on 30 Nov 2026"
export const leftWords = (leftOn: string) => `Left on ${formatRateDate(leftOn, true)}`

// The next staff number after the group's highest of the same prefix: KHG-0025 → KHG-0026.
export function nextStaffNumber(prefix: string, taken: readonly string[]): string {
  const pattern = new RegExp(`^${prefix.replace(/[^A-Z0-9]/g, '')}-(\\d+)$`)
  let highest = 0
  for (const number of taken) {
    const match = pattern.exec(number.toUpperCase())
    if (match?.[1]) highest = Math.max(highest, Number(match[1]))
  }
  return `${prefix}-${String(highest + 1).padStart(4, '0')}`
}

// "Kora Hotels Group" → "KHG": the group's initials, for staff numbers.
export function staffPrefix(groupName: string): string {
  const letters = groupName
    .split(/\s+/)
    .map((word) => word.replace(/[^A-Za-z0-9]/g, '').charAt(0))
    .join('')
    .toUpperCase()
  return (letters || 'EMP').slice(0, 4)
}

// --- Field schemas ----------------------------------------------------------------------------------

const PAY_AMOUNT = /^\d{1,12}(\.\d+)?$/

// A pay amount as typed ("150000", "150,000.00", "₦150,000.00"): naira, at most 2 decimals, above
// ₦0.00 (an amount that rounds to ₦0.00 is refused).
export const payAmountSchema = z
  .string()
  .transform((value) => value.replace(/[,₦\s]/g, ''))
  .refine((value) => PAY_AMOUNT.test(value), 'Enter an amount like 150,000.00')
  .refine((value) => (value.split('.')[1] ?? '').length <= 2, 'Use at most 2 decimals')
  .transform((value) => toAmount(value))
  .refine((value) => dec(value).greaterThan(0), 'Enter an amount above ₦0.00')

// A year-to-date figure: zero is a real answer (no PAYE yet).
export const ytdAmountSchema = z
  .string()
  .transform((value) => value.replace(/[,₦\s]/g, '') || '0')
  .refine((value) => PAY_AMOUNT.test(value), 'Enter an amount like 1,250,000.00')
  .refine((value) => (value.split('.')[1] ?? '').length <= 2, 'Use at most 2 decimals')
  .transform((value) => toAmount(value))

export const staffNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9/-]{0,19}$/, 'Use letters, numbers and dashes, like KHG-0026')

const text = (min: number, max: number, empty: string, long: string) =>
  z.string().trim().min(min, empty).max(max, long)

// Optional text: '' clears it (the API stores null). Outputs stay strings, so a parsed input parses
// again unchanged.
const optional = (max: number, long: string, check?: { pattern: RegExp; message: string }) =>
  z
    .string()
    .trim()
    .max(max, long)
    .refine((value) => value === '' || !check || check.pattern.test(value), check?.message)

export const employeeAccountNumberSchema = z
  .string()
  .transform((value) => value.replace(/[\s-]/g, ''))
  .refine((value) => /^\d{10}$/.test(value), 'Account numbers are 10 digits.')

const taxIdField = optional(20, 'Use 20 characters or fewer', {
  pattern: /^[0-9A-Za-z-]{6,20}$/,
  message: 'Enter the tax ID as issued, like 21847390-0001',
})
const pensionNumberField = z
  .string()
  .transform((value) => value.replace(/\s/g, '').toUpperCase())
  .refine(
    (value) => value === '' || /^PEN\d{12}$/.test(value),
    'Pension numbers look like PEN100012345678',
  )
const nhfNumberField = optional(20, 'Use 20 characters or fewer', {
  pattern: /^[0-9A-Za-z/-]{4,20}$/,
  message: 'Enter the NHF number as issued',
})
const stateField = z
  .string()
  .refine(
    (value) => value === '' || (NIGERIAN_STATES as readonly string[]).includes(value),
    'Choose a state',
  )

// The details anyone who manages employees edits. The statutory numbers (tax ID, PFA, pension and
// NHF numbers) are pay details: sent only by someone with `employee.pay_view`; left out, they stay.
const personalShape = {
  fullName: text(2, 120, 'Enter their full name', 'Use 120 characters or fewer'),
  phone: z
    .string()
    .pipe(phoneField)
    .refine((v) => v !== undefined, 'Enter a phone number'),
  email: emailField.optional(),
  entityId: idSchema,
  propertyIds: z.array(idSchema).min(1, 'Pick at least one hotel').max(20),
  department: z.enum(employeeDepartmentSchema.options, 'Choose the department'),
  jobTitle: text(2, 80, 'Enter their job, like Room attendant', 'Use 80 characters or fewer'),
  startDate: calendarDateSchema,
  stateOfResidence: stateField.optional(),
  taxId: taxIdField.optional(),
  pfa: optional(80, 'Use 80 characters or fewer').optional(),
  pensionNumber: pensionNumberField.optional(),
  nhfNumber: nhfNumberField.optional(),
}

export const componentAmountSchema = z.object({
  componentId: idSchema,
  // '' or left out: not paid.
  amount: z.string(),
})

function checkPay(
  v: { engagement: Engagement; dailyRate?: string | undefined; components?: unknown[] | undefined },
  ctx: z.RefinementCtx,
) {
  if (v.engagement === 'casual' && !v.dailyRate) {
    ctx.addIssue({ code: 'custom', path: ['dailyRate'], message: 'Enter the daily rate' })
  }
}

function checkBank(
  v: {
    bankName?: string | undefined
    accountNumber?: string | undefined
    accountName?: string | undefined
  },
  ctx: z.RefinementCtx,
) {
  const any = Boolean(v.bankName || v.accountNumber || v.accountName)
  if (!any) return
  if (!v.bankName) ctx.addIssue({ code: 'custom', path: ['bankName'], message: 'Enter the bank' })
  if (!v.accountNumber || !/^\d{10}$/.test(v.accountNumber)) {
    ctx.addIssue({
      code: 'custom',
      path: ['accountNumber'],
      message: 'Account numbers are 10 digits.',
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

export const createEmployeeSchema = z
  .object({
    ...personalShape,
    staffNumber: staffNumberSchema,
    engagement: engagementSchema,
    dailyRate: z
      .string()
      .transform((v) => v.trim())
      .optional(),
    components: z.array(componentAmountSchema).max(30).optional(),
    bankName: z.string().trim().max(60, 'Keep the bank name under 60 characters').optional(),
    accountNumber: z
      .string()
      .transform((value) => value.replace(/[\s-]/g, ''))
      .optional(),
    accountName: z
      .string()
      .trim()
      .max(120, 'Keep the account name under 120 characters')
      .optional(),
    memberId: z.uuid().nullable().optional(),
    idempotencyKey: idSchema,
  })
  .superRefine(checkPay)
  .superRefine(checkBank)
export type CreateEmployeeInput = z.input<typeof createEmployeeSchema>

export const updateEmployeeSchema = z.object({
  employeeId: idSchema,
  version: z.number().int().min(1),
  ...personalShape,
  // The form never holds the number on file (D54): left blank, the phone stays.
  phone: phoneField.optional(),
})
export type UpdateEmployeeInput = z.input<typeof updateEmployeeSchema>

export const employeeReasonSchema = z
  .string()
  .trim()
  .min(EMPLOYEE_REASON_MIN, 'Give a reason in a few words')
  .max(200, 'Use 200 characters or fewer')

// Show (D54): the employee's phone (anyone who reads employees) or whole account number
// (`employee.pay_view`), one click each, audited. Privacy gaps: the tax ID, pension and NHF
// numbers too, with the account number's rule.
export const EMPLOYEE_REVEAL_FIELDS = [
  'phone',
  'account',
  'taxId',
  'pensionNumber',
  'nhfNumber',
] as const
export type EmployeeRevealField = (typeof EMPLOYEE_REVEAL_FIELDS)[number]
export const revealEmployeeSchema = z.object({
  employeeId: idSchema,
  which: z.enum(EMPLOYEE_REVEAL_FIELDS),
})
export const revealedEmployeeSchema = z.object({ value: z.string() })

export const changeBankSchema = z.object({
  employeeId: idSchema,
  version: z.number().int().min(1),
  bankName: text(2, 60, 'Enter the bank', 'Keep the bank name under 60 characters'),
  accountNumber: employeeAccountNumberSchema,
  accountName: text(
    2,
    120,
    'Enter the account name as the bank shows it',
    'Keep the account name under 120 characters',
  ),
  reason: employeeReasonSchema,
})
export type ChangeBankInput = z.input<typeof changeBankSchema>

export const changePaySchema = z
  .object({
    employeeId: idSchema,
    version: z.number().int().min(1),
    effectiveFrom: calendarDateSchema,
    engagement: engagementSchema,
    dailyRate: z
      .string()
      .transform((v) => v.trim())
      .optional(),
    components: z.array(componentAmountSchema).max(30),
    // Needed when the change takes effect before today (a back-dated pay change).
    reason: z.string().trim().max(200, 'Use 200 characters or fewer').optional(),
  })
  .superRefine(checkPay)
export type ChangePayInput = z.input<typeof changePaySchema>

// Service charge points: 0.5 to 10, in halves or tenths (1 for everyone gives equal shares).
export const serviceChargePointsSchema = z
  .string()
  .trim()
  .regex(/^\d{1,2}(\.\d)?$/, 'Enter points like 1 or 1.5')
  .refine((v) => dec(v).gte('0.5') && dec(v).lte(10), 'Points are 0.5 to 10')
  .transform((v) => dec(v).toFixed(1))

// Brick 15: who shares the service charge, with how many points, and whether pension and NHF apply.
export const setShareTermsSchema = z.object({
  employeeId: idSchema,
  version: z.number().int().min(1),
  serviceChargeEligible: z.boolean(),
  serviceChargePoints: serviceChargePointsSchema,
  pensionAndNhf: z.boolean(),
})
export type SetShareTermsInput = z.input<typeof setShareTermsSchema>

// "Shares service charge · 2 points"
export const shareTermsWords = (eligible: boolean, points: string) =>
  eligible
    ? `Shares service charge · ${dec(points).toString()} ${dec(points).equals(1) ? 'point' : 'points'}`
    : "Doesn't share service charge"

export const setYtdSchema = z.object({
  employeeId: idSchema,
  version: z.number().int().min(1),
  taxYear: z.number().int().min(2020).max(2100),
  gross: ytdAmountSchema,
  paye: ytdAmountSchema,
  pension: ytdAmountSchema,
  months: z.number().int().min(0, 'Months are 0 to 12').max(12, 'Months are 0 to 12'),
})
export type SetYtdInput = z.input<typeof setYtdSchema>

export const markLeftSchema = z.object({
  employeeId: idSchema,
  version: z.number().int().min(1),
  leftOn: calendarDateSchema,
  reason: employeeReasonSchema,
})
export type MarkLeftInput = z.input<typeof markLeftSchema>

export const archiveEmployeeSchema = z.object({
  employeeId: idSchema,
  version: z.number().int().min(1),
  reason: employeeReasonSchema,
})

export const linkMemberSchema = z.object({
  employeeId: idSchema,
  version: z.number().int().min(1),
  memberId: z.uuid().nullable(),
})

export const EMPLOYEE_FILTERS = ['active', 'left', 'archived'] as const
export type EmployeeFilter = (typeof EMPLOYEE_FILTERS)[number]

export const listEmployeesSchema = pageQuerySchema.extend({
  propertyId: idSchema.optional(),
  department: z.enum(employeeDepartmentSchema.options).optional(),
  entityId: idSchema.optional(),
  missingBank: z.boolean().optional(),
  show: z.enum(EMPLOYEE_FILTERS).optional(),
  search: z.string().trim().max(80).optional(),
})
export type ListEmployeesInput = z.input<typeof listEmployeesSchema>

export const employeeIdSchema = z.object({ employeeId: idSchema })

// --- Views ------------------------------------------------------------------------------------------

const hotelRef = z.object({ id: z.string(), name: z.string() })

export const employeeRowSchema = z.object({
  id: z.string(),
  staffNumber: z.string(),
  fullName: z.string(),
  jobTitle: z.string(),
  department: ledgerDepartmentSchema,
  entityName: z.string(),
  hotels: z.array(z.string()),
  startDate: z.string(),
  status: z.enum(EMPLOYEE_STATUSES),
  leftOn: z.string().nullable(),
  archived: z.boolean(),
  engagement: engagementSchema,
  missingBank: z.boolean(),
})
export type EmployeeRow = z.infer<typeof employeeRowSchema>

export const employeeListSchema = pageSchema(employeeRowSchema).extend({
  // Active employees without bank details, under the other filters.
  missingBank: z.number().int(),
  // Active employees per hotel the member can see (under the company and department filters).
  headcount: z.array(z.object({ propertyId: z.string(), name: z.string(), count: z.number() })),
  none: z.boolean(),
  can: z.object({ manage: z.boolean(), payView: z.boolean() }),
})
export type EmployeeList = z.infer<typeof employeeListSchema>

export const payLineSchema = z.object({
  componentId: z.string(),
  name: z.string(),
  amount: z.string(),
  effectiveFrom: z.string(),
  taxable: z.boolean(),
  pensionable: z.boolean(),
})
export type PayLine = z.infer<typeof payLineSchema>

export const ytdSchema = z.object({
  taxYear: z.number().int(),
  gross: z.string(),
  paye: z.string(),
  pension: z.string(),
  months: z.number().int(),
  setByName: z.string(),
})

// Only with `employee.pay_view`.
export const employeePaySchema = z.object({
  dailyRate: z.string().nullable(),
  components: z.array(payLineSchema),
  history: z.array(
    z.object({
      effectiveFrom: z.string(),
      name: z.string(),
      amount: z.string().nullable(),
      byName: z.string(),
    }),
  ),
  ytd: z.array(ytdSchema),
  // The account number is never in an answer (D54): its last 4 digits here, the whole number only
  // through employees.reveal (audited as employee.bank_viewed).
  bank: z.object({ bankName: z.string(), last4: z.string(), accountName: z.string() }).nullable(),
  // Masked to the last 4 (privacy gaps): employees.reveal shows each in full, audited as
  // employee.statutory_viewed, with the same rule as the account number.
  maskedTaxId: z.string().nullable(),
  pfa: z.string().nullable(),
  maskedPensionNumber: z.string().nullable(),
  maskedNhfNumber: z.string().nullable(),
})
export type EmployeePay = z.infer<typeof employeePaySchema>

export const employeeDetailSchema = z.object({
  id: z.string(),
  staffNumber: z.string(),
  fullName: z.string(),
  // Masked (D54): employees.reveal shows it in full, audited as employee.phone_viewed.
  maskedPhone: z.string(),
  email: z.string().nullable(),
  entity: hotelRef,
  hotels: z.array(hotelRef),
  department: ledgerDepartmentSchema,
  jobTitle: z.string(),
  startDate: z.string(),
  engagement: engagementSchema,
  stateOfResidence: z.string().nullable(),
  status: z.enum(EMPLOYEE_STATUSES),
  leftOn: z.string().nullable(),
  leftReason: z.string().nullable(),
  archived: z.boolean(),
  archiveReason: z.string().nullable(),
  member: z.object({ id: z.string(), name: z.string() }).nullable(),
  version: z.number().int(),
  // What everyone who reads employees sees: the bank's name and the last 4 digits, and whether the
  // statutory numbers are on file.
  bankMasked: z.object({ bankName: z.string(), last4: z.string() }).nullable(),
  // Brick 15: service charge sharing and whether pension and NHF apply.
  shareTerms: z.object({
    serviceChargeEligible: z.boolean(),
    serviceChargePoints: z.string(),
    pensionAndNhf: z.boolean(),
  }),
  onFile: z.object({ taxId: z.boolean(), pension: z.boolean(), nhf: z.boolean() }),
  pay: employeePaySchema.nullable(),
  can: z.object({ manage: z.boolean(), payView: z.boolean() }),
})
export type EmployeeDetail = z.infer<typeof employeeDetailSchema>

export const employeeOptionsSchema = z.object({
  companies: z.array(hotelRef.extend({ hotels: z.array(hotelRef) })),
  components: z.array(
    z.object({ id: z.string(), name: z.string(), taxable: z.boolean(), pensionable: z.boolean() }),
  ),
  // Members of the group who could sign in as an employee (manage only).
  members: z.array(z.object({ id: z.string(), name: z.string(), linked: z.boolean() })),
  nextStaffNumber: z.string(),
})
export type EmployeeOptions = z.infer<typeof employeeOptionsSchema>

// --- Pay components ---------------------------------------------------------------------------------

export const payComponentFieldsSchema = z.object({
  name: text(2, 40, 'Enter a name, like Housing', 'Use 40 characters or fewer'),
  taxable: z.boolean(),
  pensionable: z.boolean(),
})
export const createPayComponentSchema = payComponentFieldsSchema
export const updatePayComponentSchema = payComponentFieldsSchema.extend({
  componentId: idSchema,
  version: z.number().int().min(1),
})
export const payComponentSchema = z.object({
  id: z.string(),
  name: z.string(),
  taxable: z.boolean(),
  pensionable: z.boolean(),
  version: z.number().int(),
})
export type PayComponent = z.infer<typeof payComponentSchema>
// Basic, Housing and Transport: emoluments under the Pension Reform Act 2014 (s.4(1)).
export const DEFAULT_PAY_COMPONENTS = [
  { name: 'Basic', taxable: true, pensionable: true },
  { name: 'Housing', taxable: true, pensionable: true },
  { name: 'Transport', taxable: true, pensionable: true },
] as const

// --- Statutory pay rules ----------------------------------------------------------------------------

export const PAYROLL_RULE_KINDS = [
  'paye_bands',
  'paye_reliefs',
  'pension',
  'nhf',
  'nsitf',
  'itf',
  'service_charge',
  // Stage 5 brick 16: the Labour Act's minimum days of each paid leave type a year.
  'leave_minimums',
] as const
export type PayrollRuleKind = (typeof PAYROLL_RULE_KINDS)[number]
export const payrollRuleKindSchema = z.enum(PAYROLL_RULE_KINDS)
export const PAYROLL_RULE_LABELS: Record<PayrollRuleKind, string> = {
  paye_bands: 'PAYE bands',
  paye_reliefs: 'PAYE reliefs',
  pension: 'Pension',
  nhf: 'NHF',
  nsitf: 'NSITF',
  itf: 'ITF',
  service_charge: 'Service charge share',
  leave_minimums: 'Leave minimums',
}

const percentSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, 'Enter a rate like 7.5')
  .refine((value) => dec(value).lte(100), 'A rate is 100 or less')
  .transform((value) => dec(value).toString())

const plainAmount = z
  .string()
  .transform((value) => value.replace(/[,₦\s]/g, ''))
  .refine((value) => PAY_AMOUNT.test(value), 'Enter an amount like 800,000.00')
  .refine((value) => (value.split('.')[1] ?? '').length <= 2, 'Use at most 2 decimals')
  .transform((value) => toAmount(value))

export const payeBandsSchema = z
  .object({
    // Annual taxable income: each band up to an amount, the last with no top.
    bands: z
      .array(z.object({ upTo: plainAmount.nullable(), ratePercent: percentSchema }))
      .min(1)
      .max(12),
  })
  .superRefine((v, ctx) => {
    v.bands.forEach((band, i) => {
      const last = i === v.bands.length - 1
      if (last !== (band.upTo === null)) {
        ctx.addIssue({
          code: 'custom',
          path: ['bands', i, 'upTo'],
          message: last ? 'The last band has no top' : 'Enter where this band ends',
        })
      }
      const before = v.bands[i - 1]?.upTo
      if (band.upTo && before && !dec(band.upTo).greaterThan(before)) {
        ctx.addIssue({
          code: 'custom',
          path: ['bands', i, 'upTo'],
          message: 'Each band ends above the one before',
        })
      }
    })
  })
export const payeReliefsSchema = z.object({
  rentPercent: percentSchema,
  rentCap: plainAmount,
  pensionDeductible: z.boolean(),
  nhfDeductible: z.boolean(),
})
export const pensionRuleSchema = z.object({
  employeePercent: percentSchema,
  employerPercent: percentSchema,
})
export const nhfRuleSchema = z.object({ employeePercent: percentSchema })
export const nsitfRuleSchema = z.object({ employerPercent: percentSchema })
export const itfRuleSchema = z.object({
  employerPercent: percentSchema,
  minEmployees: z.number().int().min(0).max(100_000),
  minTurnover: plainAmount,
})

// Whether the service charge share (Stage 5 brick 15) is taxed as pay (PAYE).
export const serviceChargeRuleSchema = z.object({ taxable: z.boolean() })

// The least a company may give each paid leave type, in days a year (brick 16).
const leaveDaysValue = z.number().int().min(0).max(365)
export const leaveMinimumsRuleSchema = z.object({
  annualDays: leaveDaysValue,
  sickDays: leaveDaysValue,
  maternityDays: leaveDaysValue,
  paternityDays: leaveDaysValue,
  compassionateDays: leaveDaysValue,
})

export const PAYROLL_RULE_VALUES = {
  paye_bands: payeBandsSchema,
  paye_reliefs: payeReliefsSchema,
  pension: pensionRuleSchema,
  nhf: nhfRuleSchema,
  nsitf: nsitfRuleSchema,
  itf: itfRuleSchema,
  service_charge: serviceChargeRuleSchema,
  leave_minimums: leaveMinimumsRuleSchema,
} as const satisfies Record<PayrollRuleKind, z.ZodType>
export type PayrollRuleValues = {
  [K in PayrollRuleKind]: z.output<(typeof PAYROLL_RULE_VALUES)[K]>
}

export const addPayrollRuleSchema = z
  .object({
    kind: payrollRuleKindSchema,
    // Null for every state; a state only where its law differs.
    state: stateField.nullable().optional(),
    effectiveFrom: calendarDateSchema,
    values: z.record(z.string(), z.unknown()),
    source: text(3, 200, 'Name the law it comes from', 'Use 200 characters or fewer'),
  })
  .superRefine((v, ctx) => {
    const parsed = PAYROLL_RULE_VALUES[v.kind].safeParse(v.values)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ code: 'custom', path: ['values', ...issue.path], message: issue.message })
      }
    }
  })
export type AddPayrollRuleInput = z.input<typeof addPayrollRuleSchema>

export const verifyPayrollRuleSchema = z.object({
  ruleId: idSchema,
  source: text(3, 200, 'Say what you checked it against', 'Use 200 characters or fewer'),
})

export const payrollRuleSchema = z.object({
  id: z.string(),
  kind: payrollRuleKindSchema,
  state: z.string().nullable(),
  effectiveFrom: z.string(),
  values: z.record(z.string(), z.unknown()),
  words: z.array(z.string()),
  source: z.string(),
  addedByName: z.string(),
  verified: z.object({ byName: z.string(), at: z.string(), source: z.string() }).nullable(),
  // The version in force today (calendar date in Lagos) for its kind and state.
  inForce: z.boolean(),
})
export type PayrollRule = z.infer<typeof payrollRuleSchema>

export const payrollRulesViewSchema = z.object({
  kinds: z.array(z.object({ kind: payrollRuleKindSchema, versions: z.array(payrollRuleSchema) })),
  components: z.array(payComponentSchema),
  can: z.object({ setup: z.boolean() }),
})
export type PayrollRulesView = z.infer<typeof payrollRulesViewSchema>

const pct = (value: string) => `${dec(value).toString()}%`

// How a rule reads on Settings › Payroll, one line each.
export function payrollRuleWords(kind: PayrollRuleKind, raw: unknown): string[] {
  const parsed = PAYROLL_RULE_VALUES[kind].safeParse(raw)
  if (!parsed.success) return ['Values not readable']
  switch (kind) {
    case 'paye_bands': {
      const { bands } = parsed.data as PayrollRuleValues['paye_bands']
      return bands.map((band, i) => {
        const from = bands[i - 1]?.upTo
        if (band.upTo === null) {
          return `${pct(band.ratePercent)} above ${naira(from ?? '0')} a year`
        }
        return `${pct(band.ratePercent)} ${from ? `from ${naira(from)} ` : ''}to ${naira(band.upTo)} a year`
      })
    }
    case 'paye_reliefs': {
      const v = parsed.data as PayrollRuleValues['paye_reliefs']
      return [
        `Rent relief ${pct(v.rentPercent)} of rent paid, at most ${naira(v.rentCap)} a year`,
        v.pensionDeductible ? 'Employee pension deducted before tax' : 'Pension not deducted',
        v.nhfDeductible ? 'NHF deducted before tax' : 'NHF not deducted',
      ]
    }
    case 'pension': {
      const v = parsed.data as PayrollRuleValues['pension']
      return [
        `Employee ${pct(v.employeePercent)} · employer ${pct(v.employerPercent)} of pensionable pay`,
      ]
    }
    case 'nhf': {
      const v = parsed.data as PayrollRuleValues['nhf']
      return [`Employee ${pct(v.employeePercent)} of basic pay`]
    }
    case 'nsitf': {
      const v = parsed.data as PayrollRuleValues['nsitf']
      return [`Employer ${pct(v.employerPercent)} of total pay`]
    }
    case 'itf': {
      const v = parsed.data as PayrollRuleValues['itf']
      return [
        `Employer ${pct(v.employerPercent)} of annual payroll, with ${v.minEmployees} or more staff or ${naira(v.minTurnover)} turnover`,
      ]
    }
    case 'service_charge': {
      const v = parsed.data as PayrollRuleValues['service_charge']
      return [v.taxable ? 'Taxed as pay (PAYE)' : 'Not taxed']
    }
    case 'leave_minimums': {
      const v = parsed.data as PayrollRuleValues['leave_minimums']
      return [
        `Annual ${v.annualDays} · sick ${v.sickDays} · maternity ${v.maternityDays} days a year`,
        `Paternity ${v.paternityDays} · compassionate ${v.compassionateDays} days a year`,
      ]
    }
  }
}

// What Vento seeds for every group, To verify (plan ⚑ 5; nigeria-compliance skill). Checked against
// public sources on 15 Dec 2026, none settled until the group's accountant records the source.
export const PAYROLL_RULE_DEFAULTS: readonly {
  kind: PayrollRuleKind
  effectiveFrom: string
  values: Record<string, unknown>
  source: string
}[] = [
  {
    kind: 'paye_bands',
    effectiveFrom: '2026-01-01',
    values: {
      bands: [
        { upTo: '800000.00', ratePercent: '0' },
        { upTo: '3000000.00', ratePercent: '15' },
        { upTo: '12000000.00', ratePercent: '18' },
        { upTo: '25000000.00', ratePercent: '21' },
        { upTo: '50000000.00', ratePercent: '23' },
        { upTo: null, ratePercent: '25' },
      ],
    },
    source: 'Nigeria Tax Act 2025, Fourth Schedule (in force 1 Jan 2026)',
  },
  {
    kind: 'paye_reliefs',
    effectiveFrom: '2026-01-01',
    values: {
      rentPercent: '20',
      rentCap: '500000.00',
      pensionDeductible: true,
      nhfDeductible: true,
    },
    source: 'Nigeria Tax Act 2025, s.30 (rent relief; no consolidated relief allowance)',
  },
  {
    kind: 'pension',
    effectiveFrom: '2014-07-01',
    values: { employeePercent: '8', employerPercent: '10' },
    source: 'Pension Reform Act 2014, s.4(1)',
  },
  {
    kind: 'nhf',
    effectiveFrom: '1992-01-01',
    values: { employeePercent: '2.5' },
    source: 'National Housing Fund Act 1992, s.4 (whether still compulsory: to verify)',
  },
  {
    kind: 'nsitf',
    effectiveFrom: '2011-01-01',
    values: { employerPercent: '1' },
    source: "Employees' Compensation Act 2010, s.33",
  },
  {
    kind: 'itf',
    effectiveFrom: '2011-01-01',
    values: { employerPercent: '1', minEmployees: 5, minTurnover: '50000000.00' },
    source: 'Industrial Training Fund (Amendment) Act 2011, s.6',
  },
  {
    kind: 'service_charge',
    effectiveFrom: '2026-01-01',
    values: { taxable: true },
    source:
      'Nigeria Tax Act 2025: service charge shared to staff taxed as employment income (to verify)',
  },
  {
    // The Act counts annual and sick leave in working days and maternity as 12 weeks; Vento counts
    // calendar days (to verify with the accountant or a labour lawyer).
    kind: 'leave_minimums',
    effectiveFrom: '2004-01-01',
    values: {
      annualDays: 6,
      sickDays: 12,
      maternityDays: 84,
      paternityDays: 0,
      compassionateDays: 0,
    },
    source:
      'Labour Act Cap L1 LFN 2004, ss.16, 18, 54 (6 working days annual, 12 sick, 12 weeks maternity; none for paternity)',
  },
]
