// Employees (spec: docs/specs/stage-5-employees.md). Behind the hr_payroll switch, online only and
// on a personal sign-in (refused in a PIN session). An employee is read by anyone with access to one
// of their hotels and changed only with access to all of them; pay components and statutory pay
// rules are group-wide. No input carries an organizationId.
import { oc } from '@orpc/contract'
import {
  addPayrollRuleSchema,
  archiveEmployeeSchema,
  changeBankSchema,
  changePaySchema,
  createEmployeeSchema,
  createPayComponentSchema,
  employeeDetailSchema,
  employeeIdSchema,
  employeeListSchema,
  employeeOptionsSchema,
  linkMemberSchema,
  listEmployeesSchema,
  markLeftSchema,
  payComponentSchema,
  payrollRuleSchema,
  payrollRulesViewSchema,
  revealEmployeeSchema,
  revealedEmployeeSchema,
  setShareTermsSchema,
  setYtdSchema,
  updateEmployeeSchema,
  updatePayComponentSchema,
  verifyPayrollRuleSchema,
} from '../employees.ts'

// `data.code` on errors from these procedures.
export const EMPLOYEE_ERROR_CODES = [
  'FEATURE_OFF',
  'BAD_REQUEST',
  'FORBIDDEN',
  'PERSONAL_SIGN_IN',
  'EMPLOYEE_NOT_FOUND',
  'EMPLOYEE_CHANGED',
  'EMPLOYEE_NOT_ACTIVE',
  'EMPLOYEE_NOT_LEFT',
  'ALL_HOTELS_NEEDED',
  'STAFF_NUMBER_TAKEN',
  'HOTELS_OF_COMPANY',
  'COMPONENT_NOT_FOUND',
  'COMPONENT_NAME_TAKEN',
  'MEMBER_NOT_FOUND',
  'MEMBER_LINKED',
  'LEFT_BEFORE_START',
  'PAY_BEFORE_START',
  'REASON_NEEDED',
  'COMPONENT_FIXED',
  'BANK_UNCHANGED',
  'RULE_NOT_FOUND',
  'RULE_EXISTS',
  'RULE_VERIFIED',
] as const
export type EmployeeErrorCode = (typeof EMPLOYEE_ERROR_CODES)[number]

export const employeesContract = {
  employees: {
    list: oc.input(listEmployeesSchema).output(employeeListSchema),
    get: oc.input(employeeIdSchema).output(employeeDetailSchema),
    reveal: oc.input(revealEmployeeSchema).output(revealedEmployeeSchema),
    options: oc.input(employeeIdSchema.partial()).output(employeeOptionsSchema),
    create: oc.input(createEmployeeSchema).output(employeeDetailSchema),
    update: oc.input(updateEmployeeSchema).output(employeeDetailSchema),
    changeBank: oc.input(changeBankSchema).output(employeeDetailSchema),
    changePay: oc.input(changePaySchema).output(employeeDetailSchema),
    setYtd: oc.input(setYtdSchema).output(employeeDetailSchema),
    setShareTerms: oc.input(setShareTermsSchema).output(employeeDetailSchema),
    markLeft: oc.input(markLeftSchema).output(employeeDetailSchema),
    archive: oc.input(archiveEmployeeSchema).output(employeeDetailSchema),
    linkMember: oc.input(linkMemberSchema).output(employeeDetailSchema),
  },
  payroll: {
    rules: oc.output(payrollRulesViewSchema),
    addRule: oc.input(addPayrollRuleSchema).output(payrollRuleSchema),
    verifyRule: oc.input(verifyPayrollRuleSchema).output(payrollRuleSchema),
    addComponent: oc.input(createPayComponentSchema).output(payComponentSchema),
    updateComponent: oc.input(updatePayComponentSchema).output(payComponentSchema),
  },
}
