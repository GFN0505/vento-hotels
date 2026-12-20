// What every roster and attendance procedure does first (spec: "Permissions", "Property scoping"):
// the Rosters & attendance switch (inside HR & payroll), a personal sign-in, the permission, then the
// hotel within the member's reach (else "not found"). Shift times and grace are per hotel, Vento's
// defaults until someone saves them.
import {
  DEFAULT_GRACE_MINUTES,
  DEFAULT_SHIFT_TIMES,
  type LedgerDepartment,
  type Permission,
  ROSTER_READERS,
  type ShiftTimes,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { employeeHotels, employees } from '../db/schema/employees.ts'
import { rosterSettings } from '../db/schema/rosters.ts'
import { type BookingHotel, loadBookingHotel } from '../reservations/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import {
  CORRECT_ONLY,
  noPermission,
  PIN_ONLY,
  personalSignIn,
  READ_ONLY,
  ROSTER_ONLY,
} from './errors.ts'

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
export type Reader = Pick<Database, 'select' | 'selectDistinctOn' | 'execute'>
export type Db = Pick<Database, 'select' | 'selectDistinctOn' | 'execute' | 'transaction'>
export type Scope = { organizationId: string; propertyId: string }

function needs(access: Access, permissions: readonly Permission[], message: string): void {
  requireFeature(access, 'rosters_attendance')
  // A PIN session never plans rosters or corrects attendance: say what to do, not "no permission".
  if (access.deviceId) throw personalSignIn()
  if (!permissions.some((p) => can(access, p))) throw noPermission(message)
}

export const requireRead = (access: Access) => needs(access, ROSTER_READERS, READ_ONLY)
export const requireRoster = (access: Access) => needs(access, ['roster.manage'], ROSTER_ONLY)
export const requireCorrect = (access: Access) =>
  needs(access, ['attendance.correct'], CORRECT_ONLY)
export const requirePinSetter = (access: Access) => needs(access, ['employee.manage'], PIN_ONLY)

export const hotelFor = (db: Reader, access: Access, propertyId: string): Promise<BookingHotel> =>
  loadBookingHotel(db, access, propertyId)

export type HotelSettings = { shifts: ShiftTimes; graceMinutes: number }

export async function settingsOf(
  db: Pick<Database, 'select'>,
  scope: Scope,
): Promise<HotelSettings> {
  const [row] = await db
    .select({ shifts: rosterSettings.shifts, graceMinutes: rosterSettings.graceMinutes })
    .from(rosterSettings)
    .where(
      and(
        eq(rosterSettings.organizationId, scope.organizationId),
        eq(rosterSettings.propertyId, scope.propertyId),
      ),
    )
  return row ?? { shifts: DEFAULT_SHIFT_TIMES, graceMinutes: DEFAULT_GRACE_MINUTES }
}

// One group's roster week, held for the transaction: a roster write and a leave approval on the same
// week queue behind each other, so a save that read the leave before the approval never lands a
// shift on the leave's days (brick 16). Weeks are always taken in date order.
export async function holdRosterWeek(
  tx: Pick<Database, 'execute'>,
  organizationId: string,
  weekStart: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`roster-week:${organizationId}:${weekStart}`}, 0))`,
  )
}

// The departments a head of department looks after, by role: what they enter leave for (brick 16).
// Anyone else with the permission (HR, the GM, the owner) works across departments.
export const HEAD_OF_DEPARTMENT: Partial<Record<string, readonly LedgerDepartment[]>> = {
  housekeeping_supervisor: ['rooms', 'laundry'],
  fnb_manager: ['food', 'beverage', 'events'],
}

// Who a department's roster lists: its active employees at the hotel, and anyone already on it.
export async function departmentStaff(
  db: Pick<Database, 'select'>,
  scope: Scope,
  department: LedgerDepartment,
  alsoIds: readonly string[] = [],
) {
  return db
    .select({
      id: employees.id,
      fullName: employees.fullName,
      staffNumber: employees.staffNumber,
      jobTitle: employees.jobTitle,
    })
    .from(employees)
    .innerJoin(
      employeeHotels,
      and(
        eq(employeeHotels.employeeId, employees.id),
        eq(employeeHotels.propertyId, scope.propertyId),
      ),
    )
    .where(
      and(
        eq(employees.organizationId, scope.organizationId),
        or(
          and(
            eq(employees.department, department),
            eq(employees.status, 'active'),
            isNull(employees.archivedAt),
          ),
          alsoIds.length ? inArray(employees.id, [...alsoIds]) : sql`false`,
        ),
      ),
    )
    .orderBy(asc(employees.fullName))
}

// The employee linked to the member, if any: nobody corrects their own attendance.
export async function ownEmployeeId(
  db: Pick<Database, 'select'>,
  access: Access,
): Promise<string | null> {
  const [row] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(
      and(
        eq(employees.organizationId, access.organizationId),
        eq(employees.memberId, access.memberId),
      ),
    )
  return row?.id ?? null
}
