// Payroll runs and payslips (spec: docs/specs/stage-5-payroll-run.md). One run per company and month,
// draft → reviewed → approved → paid (a draft can be discarded); every deduction line names its
// statutory pay rule version and rate; approved runs never change. Pay figures travel only to readers
// with `employee.pay_view` and a payroll permission. The API checks every rule again; these drive the
// screens and the words.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { payAmountSchema } from './employees.ts'
import { idSchema } from './ids.ts'
import { ledgerDepartmentSchema, monthLabel, monthSchema } from './ledger.ts'
import { dec, formatMoney } from './money.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'
import { formatRateDate } from './rates.ts'

export const PAYROLL_RUN_STATUSES = ['draft', 'reviewed', 'approved', 'paid', 'discarded'] as const
export type PayrollRunStatus = (typeof PAYROLL_RUN_STATUSES)[number]
export const PAYROLL_RUN_STATUS_LABELS: Record<PayrollRunStatus, string> = {
  draft: 'Draft',
  reviewed: 'Waiting for approval',
  approved: 'Approved',
  paid: 'Paid',
  discarded: 'Discarded',
}

// What each deduction or employer cost line is.
export const PAYROLL_LINE_CODES = [
  'paye',
  'pension',
  'nhf',
  'pension_employer',
  'nsitf',
  'itf',
] as const
export type PayrollLineCode = (typeof PAYROLL_LINE_CODES)[number]

export const PAYROLL_ADJUSTMENT_KINDS = ['addition', 'deduction'] as const
export type PayrollAdjustmentKind = (typeof PAYROLL_ADJUSTMENT_KINDS)[number]

// The remittance schedules a run produces, each a row on Finance › Tax › Remittances.
export const PAYROLL_REMITTANCE_KINDS = ['paye', 'pension', 'nhf', 'nsitf', 'itf'] as const
export type PayrollRemittanceKind = (typeof PAYROLL_REMITTANCE_KINDS)[number]

export const PAYROLL_REASON_MIN = 3
const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// --- Words ------------------------------------------------------------------------------------------

// "Salary Nov 2026": the bank schedule's narration.
export const salaryNarration = (month: string) =>
  `Salary ${monthLabel(month, false).slice(0, 3)} ${month.slice(0, 4)}`
// "Prepare November"
export const prepareWords = (month: string) => `Prepare ${monthLabel(month, false)}`
// "What changed since October"
export const payrollChangedSinceWords = (previousMonth: string) =>
  `What changed since ${monthLabel(previousMonth, false)}`
export const paidOnWords = (date: string) => `Paid on ${formatRateDate(date, true)}`
export const NEEDS_CONNECTION_PAYROLL = "You're offline. Payroll needs a connection."

// --- Service charge and casual staff (brick 15) -----------------------------------------------------

export const PAYROLL_DAYS_FROM = ['attendance', 'typed', 'assumed'] as const
export type PayrollDaysFrom = (typeof PAYROLL_DAYS_FROM)[number]
// The earning lines brick 15 adds to a line, by these names on the payslip.
export const SERVICE_CHARGE_SHARE = 'Service charge share'
export const DAILY_PAY = 'Daily pay'

// "Daily pay · 12 days × ₦6,000.00"
export const dailyPayWords = (days: number, rate: string) =>
  `${DAILY_PAY} · ${days} ${days === 1 ? 'day' : 'days'} × ${naira(rate)}`
// "18 days worked · from attendance"
export function daysWorkedWords(days: number, from: PayrollDaysFrom): string {
  const count = `${days} ${days === 1 ? 'day' : 'days'} worked`
  if (from === 'attendance') return `${count} · from attendance`
  if (from === 'typed') return `${count} · typed`
  return `${count} · not typed`
}
// "Kora Victoria Island: ₦984,245.04 collected, 5% kept (₦49,212.25), ₦935,032.79 shared by 14"
export function poolWords(pool: {
  hotelName: string
  collected: string
  retainedPercent: string
  retained: string
  shared: string
  sharers: number
}): string {
  const kept = dec(pool.retained).greaterThan(0)
    ? `, ${dec(pool.retainedPercent).toString()}% kept (${naira(pool.retained)})`
    : ''
  if (pool.sharers === 0) {
    return `${pool.hotelName}: ${naira(pool.collected)} collected${kept}. Nobody eligible worked, so it stays in service charge payable.`
  }
  return `${pool.hotelName}: ${naira(pool.collected)} collected${kept}, ${naira(pool.shared)} shared by ${pool.sharers}`
}

// "Pension 8%", "NHF 2.5% of basic", "PAYE · bands from 1 Jan 2026"
export function deductionLabel(line: {
  code: PayrollLineCode
  ratePercent: string | null
  ruleFrom: string
}): string {
  const pct = line.ratePercent === null ? '' : ` ${dec(line.ratePercent).toString()}%`
  switch (line.code) {
    case 'paye':
      return `PAYE · bands from ${formatRateDate(line.ruleFrom, true)}`
    case 'pension':
      return `Pension${pct}`
    case 'nhf':
      return `NHF${pct} of basic`
    case 'pension_employer':
      return `Pension${pct}`
    case 'nsitf':
      return `NSITF${pct}`
    case 'itf':
      return `ITF${pct}`
  }
}

// --- Inputs -----------------------------------------------------------------------------------------

const reason = z
  .string()
  .trim()
  .min(PAYROLL_REASON_MIN, 'Give a reason')
  .max(200, 'Use 200 characters or fewer')

export const runIdSchema = z.object({ runId: idSchema })
export const runVersionSchema = runIdSchema.extend({ version: z.number().int().min(1) })

export const listPayrollRunsSchema = pageQuerySchema.extend({
  // The hotel switch: that hotel's company. Absent: every company the member can see whole.
  propertyId: idSchema.optional(),
})
export type ListPayrollRunsInput = z.input<typeof listPayrollRunsSchema>

// D34: service charge is shared by days worked, so Prepare and Recalculate stop when the days
// counted cover less than this share of the days expected (rostered shifts, or the days elapsed in
// the month while employed when there's no roster), unless a reason is given. A check on the
// figures, not a statutory value.
export const SERVICE_CHARGE_ATTENDANCE_MIN_PERCENT = 50

// The reason to share service charge on attendance that looks incomplete (ATTENDANCE_SHORT).
const attendanceReason = reason.optional()

export const preparePayrollRunSchema = z.object({
  entityId: idSchema,
  month: monthSchema,
  idempotencyKey: idSchema,
  attendanceReason,
})
export const recalculatePayrollRunSchema = runVersionSchema.extend({ attendanceReason })
export type PreparePayrollRunInput = z.input<typeof preparePayrollRunSchema>

export const addPayrollLineSchema = runVersionSchema.extend({
  employeeId: idSchema,
  kind: z.enum(PAYROLL_ADJUSTMENT_KINDS, 'Choose Addition or Deduction'),
  label: z
    .string()
    .trim()
    .min(2, 'Name the line, like Overtime or Uniform')
    .max(60, 'Use 60 characters or fewer'),
  amount: payAmountSchema,
  // Additions only: whether PAYE applies to it.
  taxable: z.boolean().default(true),
  reason,
  idempotencyKey: idSchema,
})
export type AddPayrollLineInput = z.input<typeof addPayrollLineSchema>

export const removePayrollLineSchema = runVersionSchema.extend({ adjustmentId: idSchema })
export const discardPayrollRunSchema = runVersionSchema.extend({ reason })
export const submitPayrollRunSchema = runVersionSchema.extend({ idempotencyKey: idSchema })
export const markPayrollPaidSchema = runVersionSchema.extend({
  paidOn: calendarDateSchema,
  bankAccountId: idSchema,
  idempotencyKey: idSchema,
})
export type MarkPayrollPaidInput = z.input<typeof markPayrollPaidSchema>
export const payslipInputSchema = runIdSchema.extend({ lineId: idSchema })
// Days worked typed into a draft run, when Rosters & attendance is off.
export const setPayrollDaysSchema = runVersionSchema.extend({
  employeeId: idSchema,
  days: z
    .number('Enter the days worked')
    .int('Enter whole days')
    .min(0, 'Days are 0 or more')
    .max(31, 'Days are 31 or fewer'),
})
export type SetPayrollDaysInput = z.input<typeof setPayrollDaysSchema>

// A hotel's retained % of its service charge pool (Settings › Payroll).
export const setServiceChargeRetainedSchema = z.object({
  propertyId: idSchema,
  retainedPercent: z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a % like 5')
    .refine((v) => dec(v).lte(100), 'Keep 100% or less')
    .transform((v) => dec(v).toFixed(2)),
  reason: reason,
})
export type SetServiceChargeRetainedInput = z.input<typeof setServiceChargeRetainedSchema>
export const serviceChargeSettingsSchema = z.object({
  hotels: z.array(
    z.object({ propertyId: idSchema, hotelName: z.string(), retainedPercent: z.string() }),
  ),
  can: z.object({ setup: z.boolean() }),
})
export type ServiceChargeSettings = z.infer<typeof serviceChargeSettingsSchema>

// --- Views ------------------------------------------------------------------------------------------

export const payrollTotalsSchema = z.object({
  headcount: z.number().int(),
  gross: z.string(),
  additions: z.string(),
  paye: z.string(),
  pension: z.string(),
  nhf: z.string(),
  otherDeductions: z.string(),
  net: z.string(),
  pensionEmployer: z.string(),
  nsitf: z.string(),
  itf: z.string(),
  // Employer pension, NSITF and ITF.
  employerCosts: z.string(),
  // Inside gross: the service charge shared on the run.
  serviceChargeShare: z.string(),
})
export type PayrollTotals = z.infer<typeof payrollTotalsSchema>

export const payrollRunRowSchema = z.object({
  id: idSchema,
  entityId: idSchema,
  companyName: z.string(),
  month: z.string(),
  monthLabel: z.string(),
  status: z.enum(PAYROLL_RUN_STATUSES),
  statusLabel: z.string(),
  headcount: z.number().int(),
  net: z.string(),
  preparedByName: z.string(),
  approvedByName: z.string().nullable(),
  selfApproved: z.boolean(),
  paidOn: z.string().nullable(),
})
export type PayrollRunRow = z.infer<typeof payrollRunRowSchema>

export const payrollRunListSchema = pageSchema(payrollRunRowSchema).extend({
  companies: z.array(z.object({ id: idSchema, name: z.string() })),
  // "Prepare November" for the company the hotel switch picks: the month after its latest run,
  // never after the current month. Null when there is nothing to prepare or no right to.
  next: z
    .object({ entityId: idSchema, companyName: z.string(), month: z.string(), words: z.string() })
    .nullable(),
  can: z.object({ prepare: z.boolean() }),
})
export type PayrollRunList = z.infer<typeof payrollRunListSchema>

export const payrollDeductionSchema = z.object({
  code: z.enum(PAYROLL_LINE_CODES),
  label: z.string(),
  ratePercent: z.string().nullable(),
  base: z.string(),
  amount: z.string(),
  ruleId: idSchema,
  ruleFrom: z.string(),
  ruleState: z.string().nullable(),
  // Employer costs are shown, never deducted from pay.
  employer: z.boolean(),
})
export type PayrollDeduction = z.infer<typeof payrollDeductionSchema>

export const payrollEarningSchema = z.object({ name: z.string(), amount: z.string() })

export const payrollAdjustmentSchema = z.object({
  id: idSchema,
  employeeId: idSchema,
  kind: z.enum(PAYROLL_ADJUSTMENT_KINDS),
  label: z.string(),
  amount: z.string(),
  taxable: z.boolean(),
  reason: z.string(),
  addedByName: z.string(),
})
export type PayrollAdjustment = z.infer<typeof payrollAdjustmentSchema>

export const payrollLineSchema = z.object({
  id: idSchema,
  employeeId: idSchema,
  fullName: z.string(),
  staffNumber: z.string(),
  jobTitle: z.string(),
  department: ledgerDepartmentSchema,
  // "20 of 30 days" for a joiner or leaver; null for the whole month.
  proration: z.string().nullable(),
  engagement: z.enum(['salaried', 'casual']),
  // Casuals and service charge sharers: the days worked and where they came from.
  daysWorked: z.number().int().nullable(),
  daysFrom: z.enum(PAYROLL_DAYS_FROM).nullable(),
  serviceChargePoints: z.string().nullable(),
  serviceChargeShare: z.string(),
  // Shares service charge, but none of their hotels in the company has a pool.
  serviceChargeNoPool: z.boolean(),
  // Brick 16: unpaid leave days taken off gross, and their pay; null when none.
  unpaidLeave: z.object({ days: z.number().int(), amount: z.string() }).nullable(),
  gross: z.string(),
  additions: z.string(),
  paye: z.string(),
  pension: z.string(),
  nhf: z.string(),
  otherDeductions: z.string(),
  net: z.string(),
  employerCosts: z.string(),
  earnings: z.array(payrollEarningSchema),
  deductions: z.array(payrollDeductionSchema),
  // "GTBank ••••2210", or null with Missing bank details.
  bank: z.string().nullable(),
  email: z.boolean(),
  payslip: z.enum(['none', 'queued', 'sent', 'failed']),
})
export type PayrollLine = z.infer<typeof payrollLineSchema>

const changeSchema = z.object({ employeeId: idSchema, name: z.string(), words: z.string() })
export const payrollChangesSchema = z.object({
  // Null for a company's first run: nothing to compare with.
  since: z.string().nullable(),
  joined: z.array(changeSchema),
  left: z.array(changeSchema),
  payChanged: z.array(changeSchema),
  bankChanged: z.array(changeSchema),
  missingBank: z.array(changeSchema),
})
export type PayrollChanges = z.infer<typeof payrollChangesSchema>

// Round 2 D34: an open run whose days worked look incomplete, worked out when the run is read:
// who is furthest short (the first ten) and the acknowledgement, if one was given at these figures.
// Send for approval is refused until it is acknowledged.
export const payrollAttendanceWarningSchema = z.object({
  message: z.string(),
  counted: z.number().int(),
  expected: z.number().int(),
  basis: z.enum(['roster', 'elapsed']),
  // Days come from Attendance (Rosters & attendance on), so the warning links there.
  fromAttendance: z.boolean(),
  people: z.array(z.object({ name: z.string(), days: z.string(), expected: z.string() })),
  // Everyone short, of whom `people` lists the first ten.
  peopleShort: z.number().int(),
  acknowledged: z
    .object({ reason: z.string(), byName: z.string(), at: z.iso.datetime() })
    .nullable(),
})
export type PayrollAttendanceWarning = z.infer<typeof payrollAttendanceWarningSchema>

export const payrollRunDetailSchema = z.object({
  id: idSchema,
  version: z.number().int(),
  entityId: idSchema,
  companyName: z.string(),
  month: z.string(),
  monthLabel: z.string(),
  periodEnd: z.string(),
  status: z.enum(PAYROLL_RUN_STATUSES),
  statusLabel: z.string(),
  preparedByName: z.string(),
  changedByName: z.string(),
  approvedByName: z.string().nullable(),
  selfApproved: z.boolean(),
  sentBack: z.object({ byName: z.string(), reason: z.string() }).nullable(),
  approval: z.object({ id: idSchema, approverName: z.string() }).nullable(),
  paid: z
    .object({ paidOn: z.string(), bank: z.string(), byName: z.string(), amount: z.string() })
    .nullable(),
  journalNumber: z.string().nullable(),
  paidJournalNumber: z.string().nullable(),
  totals: payrollTotalsSchema,
  previous: payrollTotalsSchema.nullable(),
  changes: payrollChangesSchema,
  lines: z.array(payrollLineSchema),
  adjustments: z.array(payrollAdjustmentSchema),
  // People on the run with Missing bank details: their net is held, not on the bank schedule.
  held: z.object({ count: z.number().int(), amount: z.string() }),
  // Statutory rules the run uses that nobody has checked: approval waits for them.
  toVerify: z.array(z.string()),
  attendance: payrollAttendanceWarningSchema.nullable(),
  // Brick 15: each hotel's pool, and where days worked come from on this run.
  serviceCharge: z.object({
    daysFrom: z.enum(['attendance', 'typed']),
    pools: z.array(
      z.object({
        propertyId: idSchema,
        hotelName: z.string(),
        collected: z.string(),
        retainedPercent: z.string(),
        retained: z.string(),
        shared: z.string(),
        sharers: z.number().int(),
        words: z.string(),
      }),
    ),
  }),
  // The company's naira bank accounts, for Mark as paid.
  banks: z.array(z.object({ id: idSchema, label: z.string() })),
  can: z.object({
    change: z.boolean(),
    submit: z.boolean(),
    approve: z.boolean(),
    pay: z.boolean(),
    export: z.boolean(),
  }),
})
export type PayrollRunDetail = z.infer<typeof payrollRunDetailSchema>

export const payrollFileSchema = z.object({
  fileName: z.string(),
  contentType: z.string(),
  base64: z.string(),
})
export type PayrollFile = z.infer<typeof payrollFileSchema>

// A payslip as the PDF draws it.
export const payslipDataSchema = z.object({
  company: z.object({ name: z.string(), lines: z.array(z.string()) }),
  month: z.string(),
  monthLabel: z.string(),
  paidOn: z.string().nullable(),
  employee: z.object({
    fullName: z.string(),
    staffNumber: z.string(),
    jobTitle: z.string(),
    department: z.string(),
    startDate: z.string(),
    bank: z.string().nullable(),
    pfa: z.string().nullable(),
    state: z.string().nullable(),
  }),
  earnings: z.array(payrollEarningSchema),
  gross: z.string(),
  deductions: z.array(z.object({ label: z.string(), amount: z.string() })),
  totalDeductions: z.string(),
  net: z.string(),
  employer: z.array(z.object({ label: z.string(), amount: z.string() })),
  ytd: z.object({ gross: z.string(), paye: z.string(), pension: z.string() }),
  generatedOn: z.string(),
})
export type PayslipData = z.infer<typeof payslipDataSchema>

// "20 of 30 days"
export const prorationWords = (days: number, inMonth: number) =>
  days === inMonth ? null : `${days} of ${inMonth} days`
