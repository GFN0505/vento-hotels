// What the Employees pages keep in the address, read by hand in the routes (bundle-budget.json):
// nothing from @vento/shared loads with the first page.
import type { EmployeeFilter, LedgerDepartment } from '@vento/shared'

export type EmployeesSearch = {
  q?: string | undefined
  department?: LedgerDepartment | undefined
  company?: string | undefined
  missing?: true | undefined
  show?: EmployeeFilter | undefined
  page?: number | undefined
}

export type EmployeeDialog =
  | 'edit'
  | 'bank'
  | 'pay'
  | 'ytd'
  | 'left'
  | 'archive'
  | 'member'
  | 'share'
export type EmployeeSearch = { dialog?: EmployeeDialog | undefined }

const DEPARTMENTS = [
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

const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined

export function readEmployeesSearch(search: Record<string, unknown>): EmployeesSearch {
  const page = Number(search.page)
  const department = DEPARTMENTS.find((d) => d === search.department)
  const show = (['left', 'archived'] as const).find((s) => s === search.show)
  const q = text(search.q, 80)
  const company = text(search.company, 40)
  return {
    ...(q ? { q } : {}),
    ...(department ? { department } : {}),
    ...(company ? { company } : {}),
    ...(search.missing === true || search.missing === 'true' ? { missing: true as const } : {}),
    ...(show ? { show } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  }
}

export function readEmployeeSearch(search: Record<string, unknown>): EmployeeSearch {
  const dialog = (
    ['edit', 'bank', 'pay', 'ytd', 'left', 'archive', 'member', 'share'] as const
  ).find((d) => d === search.dialog)
  return dialog ? { dialog } : {}
}
