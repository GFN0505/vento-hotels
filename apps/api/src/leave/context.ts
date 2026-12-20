// What every leave procedure does first (spec: "Permissions", "Property scoping"): the Rosters &
// attendance switch (leave sits behind it, like rosters), a personal sign-in, the permission, then
// the hotel or employee within the member's reach (else "not found").
import { LEAVE_READERS, type Permission } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { employeeHotels, employees } from '../db/schema/employees.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import {
  APPROVE_ONLY,
  ENTER_ONLY,
  employeeNotFound,
  noPermission,
  personalSignIn,
  READ_ONLY,
} from './errors.ts'

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
export type Reader = Pick<Database, 'select' | 'execute'>
export type Db = Pick<Database, 'select' | 'execute' | 'transaction'>

function needs(access: Access, permissions: readonly Permission[], message: string): void {
  requireFeature(access, 'rosters_attendance')
  if (access.deviceId) throw personalSignIn()
  if (!permissions.some((p) => can(access, p))) throw noPermission(message)
}

export const requireRead = (access: Access) => needs(access, LEAVE_READERS, READ_ONLY)
export const requireEnter = (access: Access) => needs(access, ['leave.enter'], ENTER_ONLY)
export const requireApprove = (access: Access) => needs(access, ['leave.approve'], APPROVE_ONLY)
export const canApprove = (access: Access) => can(access, 'leave.approve') && !access.deviceId
export const canEnter = (access: Access) => can(access, 'leave.enter') && !access.deviceId

export type LeaveEmployee = typeof employees.$inferSelect

// An employee of the group working at the hotel (one of the member's), else "not found".
export async function employeeAt(
  db: Pick<Database, 'select'>,
  access: Access,
  employeeId: string,
  propertyId: string,
  lock = false,
): Promise<LeaveEmployee> {
  const query = db
    .select({ employee: employees })
    .from(employees)
    .innerJoin(
      employeeHotels,
      and(eq(employeeHotels.employeeId, employees.id), eq(employeeHotels.propertyId, propertyId)),
    )
    .where(
      and(
        eq(employees.id, employeeId),
        eq(employees.organizationId, access.organizationId),
        isNull(employees.archivedAt),
      ),
    )
  const [row] = lock ? await query.for('update', { of: employees }) : await query
  if (!row) throw employeeNotFound()
  return row.employee
}
