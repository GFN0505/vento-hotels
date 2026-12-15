// Words for Employees (spec: stage-5-employees.md, "UI copy"). Pure, so they are tested without a
// browser.
import {
  bankWords,
  casualWords,
  dec,
  departmentLabel,
  type EmployeeDetail,
  type EmployeeRow,
  formatMoney,
  formatRateDate,
  leftWords,
  toAmount,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
export const longDate = (date: string) => formatRateDate(date, true)
export const NEEDS_CONNECTION = "You're offline. Employees need a connection."

export const statusOf = (
  row: Pick<EmployeeRow, 'status' | 'leftOn' | 'archived'>,
): { label: string; tone: 'emerald' | 'slate' } =>
  row.status === 'left'
    ? { label: row.leftOn ? leftWords(row.leftOn) : 'Left', tone: 'slate' }
    : { label: 'Active', tone: 'emerald' }

// "Room attendant · Rooms": the job and department.
export const jobLine = (row: Pick<EmployeeRow, 'jobTitle' | 'department'>) =>
  `${row.jobTitle} · ${departmentLabel(row.department)}`

// What the Bank line says: the full account with pay rights, else the bank and last 4 digits.
export function bankLine(employee: EmployeeDetail): string {
  const full = employee.pay?.bank
  if (full) return `${full.bankName} · ${full.accountNumber} · ${full.accountName}`
  if (employee.bankMasked) return bankWords(employee.bankMasked.bankName, employee.bankMasked.last4)
  return 'Missing bank details'
}

// "Salaried" or "Casual · ₦6,000.00 a day"; the rate only for pay readers.
export function engagementLine(employee: EmployeeDetail): string {
  if (employee.engagement === 'salaried') return 'Salaried'
  return employee.pay?.dailyRate ? casualWords(employee.pay.dailyRate) : 'Casual'
}

// A statutory number: the value for pay readers, "On file" or "Not given" for others.
export function onFileLine(value: string | null | undefined, onFile: boolean, payView: boolean) {
  if (payView) return value || 'Not given'
  return onFile ? 'On file · Hidden' : 'Not given'
}

// The monthly total of the components in force.
export function monthlyTotal(employee: EmployeeDetail): string | null {
  const lines = employee.pay?.components ?? []
  if (lines.length === 0) return null
  return naira(toAmount(lines.reduce((sum, line) => sum.plus(line.amount), dec('0'))))
}
