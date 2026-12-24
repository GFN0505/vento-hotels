// Payroll runs and payslips (spec: docs/specs/stage-5-payroll-run.md). Behind the hr_payroll
// switch, online only and on a personal sign-in. A run is a company's: reading or acting on it needs
// every hotel of that company. Approve and Send back are answered in the approvals inbox (kind
// `payroll_run`). No input carries an organizationId.
import { oc } from '@orpc/contract'
import {
  addPayrollLineSchema,
  discardPayrollRunSchema,
  listPayrollRunsSchema,
  markPayrollPaidSchema,
  payrollFileSchema,
  payrollRunDetailSchema,
  payrollRunListSchema,
  payslipDataSchema,
  payslipInputSchema,
  preparePayrollRunSchema,
  recalculatePayrollRunSchema,
  removePayrollLineSchema,
  runIdSchema,
  serviceChargeSettingsSchema,
  setPayrollDaysSchema,
  setServiceChargeRetainedSchema,
  submitPayrollRunSchema,
} from '../payroll.ts'

// `data.code` on errors from these procedures.
export const PAYROLL_ERROR_CODES = [
  'FEATURE_OFF',
  'FORBIDDEN',
  'PERSONAL_SIGN_IN',
  'ALL_HOTELS_NEEDED',
  'RUN_NOT_FOUND',
  'RUN_CHANGED',
  'RUN_LOCKED',
  'RUN_EXISTS',
  'MONTH_AHEAD',
  'MONTH_LOCKED',
  'NO_EMPLOYEES',
  'NET_BELOW_ZERO',
  'RULES_TO_VERIFY',
  'RULE_MISSING',
  'SELF_APPROVAL',
  'NO_APPROVER',
  'PAID_BEFORE_APPROVAL',
  'EMPLOYEE_NOT_ON_RUN',
  'LINE_NOT_FOUND',
  'EARLIER_MONTH_OPEN',
  'LATER_MONTH_APPROVED',
  'RECALCULATE_FIRST',
  'BANK_NOT_FOUND',
  'NOTHING_TO_PAY',
  'DAYS_FROM_ATTENDANCE',
  'DAYS_NOT_NEEDED',
  'DAYS_TOO_MANY',
  'HOTEL_NOT_FOUND',
  'ATTENDANCE_SHORT',
  'ATTENDANCE_NOT_ACKNOWLEDGED',
] as const
export type PayrollErrorCode = (typeof PAYROLL_ERROR_CODES)[number]

export const payrollRunsContract = {
  payrollRuns: {
    list: oc.input(listPayrollRunsSchema).output(payrollRunListSchema),
    get: oc.input(runIdSchema).output(payrollRunDetailSchema),
    prepare: oc.input(preparePayrollRunSchema).output(payrollRunDetailSchema),
    recalculate: oc.input(recalculatePayrollRunSchema).output(payrollRunDetailSchema),
    addLine: oc.input(addPayrollLineSchema).output(payrollRunDetailSchema),
    removeLine: oc.input(removePayrollLineSchema).output(payrollRunDetailSchema),
    discard: oc.input(discardPayrollRunSchema).output(payrollRunDetailSchema),
    setDays: oc.input(setPayrollDaysSchema).output(payrollRunDetailSchema),
    submit: oc.input(submitPayrollRunSchema).output(payrollRunDetailSchema),
    markPaid: oc.input(markPayrollPaidSchema).output(payrollRunDetailSchema),
    bankSchedule: oc.input(runIdSchema).output(payrollFileSchema),
    remittanceSchedules: oc.input(runIdSchema).output(payrollFileSchema),
    payslip: oc.input(payslipInputSchema).output(payslipDataSchema),
    payslipPdf: oc.input(payslipInputSchema).output(payrollFileSchema),
    printPayslips: oc.input(runIdSchema).output(payrollFileSchema),
    // Settings › Payroll: each hotel's retained % of its service charge pool.
    serviceCharge: oc.output(serviceChargeSettingsSchema),
    setRetained: oc.input(setServiceChargeRetainedSchema).output(serviceChargeSettingsSchema),
  },
}
