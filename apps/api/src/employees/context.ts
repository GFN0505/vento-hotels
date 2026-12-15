// What every employee procedure does first (spec: "Permissions", "Property scoping"): the hr_payroll
// switch, a personal sign-in, the procedure's permission, then the employee in the member's
// organization at one of the member's hotels (else "not found"). Changing an employee also needs
// every one of their hotels. Writes lock the employee row first (FOR UPDATE), so two edits at once
// run one after the other and the second sees the first's result (and its version).
import { EMPLOYEE_READERS, type Permission } from '@vento/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { employeeHotels, employees } from '../db/schema/employees.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import {
  allHotelsNeeded,
  companyNotFound,
  employeeChanged,
  employeeNotFound,
  hotelsOfCompany,
  MANAGE_ONLY,
  noPermission,
  PAY_ONLY,
  personalSignIn,
  READ_ONLY,
  SETUP_ONLY,
} from './errors.ts'

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
export type Reader = Pick<Database, 'select' | 'execute'>
export type Db = Pick<Database, 'select' | 'execute' | 'transaction'>
export type EmployeeRow = typeof employees.$inferSelect

function needs(access: Access, permissions: readonly Permission[], message: string): void {
  requireFeature(access, 'hr_payroll')
  // A PIN session never has these (NOT_ON_SHARED_DEVICES): say what to do, not "no permission".
  if (access.deviceId) throw personalSignIn()
  if (!permissions.some((p) => can(access, p))) throw noPermission(message)
}

export const requireRead = (access: Access) => needs(access, EMPLOYEE_READERS, READ_ONLY)
export const requireManage = (access: Access) => needs(access, ['employee.manage'], MANAGE_ONLY)
export function requirePay(access: Access): void {
  needs(access, ['employee.manage'], MANAGE_ONLY)
  if (!can(access, 'employee.pay_view')) throw noPermission(PAY_ONLY)
}
export const requireSetup = (access: Access) => needs(access, ['payroll.setup'], SETUP_ONLY)
export const seesPay = (access: Access): boolean => can(access, 'employee.pay_view')

export const worksAt = (access: Access, propertyId: string): boolean =>
  access.allProperties || access.propertyIds.includes(propertyId)

export async function hotelIdsOf(db: Pick<Database, 'select'>, employeeId: string) {
  const rows = await db
    .select({ propertyId: employeeHotels.propertyId })
    .from(employeeHotels)
    .where(eq(employeeHotels.employeeId, employeeId))
    .orderBy(asc(employeeHotels.propertyId))
  return rows.map((r) => r.propertyId)
}

// An employee of the member's organization at one of the member's hotels, else "not found".
export async function findEmployee(
  db: Pick<Database, 'select'>,
  access: Access,
  employeeId: string,
): Promise<{ row: EmployeeRow; hotelIds: string[] }> {
  const [row] = await db
    .select()
    .from(employees)
    .where(and(eq(employees.id, employeeId), eq(employees.organizationId, access.organizationId)))
  if (!row) throw employeeNotFound()
  const hotelIds = await hotelIdsOf(db, row.id)
  if (!hotelIds.some((id) => worksAt(access, id))) throw employeeNotFound()
  return { row, hotelIds }
}

// The employee row FOR UPDATE, with its version checked and every hotel within the member's access.
export async function lockEmployee(
  tx: Tx,
  access: Access,
  employeeId: string,
  version?: number,
): Promise<{ row: EmployeeRow; hotelIds: string[] }> {
  const [row] = await tx
    .select()
    .from(employees)
    .where(and(eq(employees.id, employeeId), eq(employees.organizationId, access.organizationId)))
    .for('update')
  if (!row) throw employeeNotFound()
  const hotelIds = await hotelIdsOf(tx, row.id)
  if (!hotelIds.some((id) => worksAt(access, id))) throw employeeNotFound()
  if (!hotelIds.every((id) => worksAt(access, id))) throw allHotelsNeeded(row.fullName)
  if (version !== undefined && row.version !== version) throw employeeChanged()
  return { row, hotelIds }
}

// The company and hotels an employee is given: the company in the group, every hotel one of its
// own, active, and within the member's access (another group's or an unknown hotel reads as "Pick
// hotels of …", never revealing it).
export async function checkPlacement(
  db: Pick<Database, 'select'>,
  access: Access,
  entityId: string,
  propertyIds: readonly string[],
): Promise<{ entity: { id: string; name: string }; hotelIds: string[] }> {
  const [entity] = await db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(and(eq(entities.id, entityId), eq(entities.organizationId, access.organizationId)))
  if (!entity) throw companyNotFound()
  const ids = [...new Set(propertyIds)]
  const hotels = await db
    .select({ id: properties.id, entityId: properties.entityId, archivedAt: properties.archivedAt })
    .from(properties)
    .where(and(eq(properties.organizationId, access.organizationId), inArray(properties.id, ids)))
  const ok =
    hotels.length === ids.length &&
    hotels.every((h) => h.entityId === entity.id && !h.archivedAt && worksAt(access, h.id))
  if (!ok) throw hotelsOfCompany(entity.name)
  return { entity, hotelIds: ids.sort() }
}
