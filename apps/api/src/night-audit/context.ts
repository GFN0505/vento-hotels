// What every night audit procedure shares: the feature switch and permissions, the hotel (in the
// caller's organization and hotels), the hotel row FOR UPDATE at start and roll (lock step 2), the
// opening rule (23:00 on the business date in the hotel's time zone, owner decision 1) and the
// starter's access for the work the job does on their behalf.
import {
  addDays,
  calendarDateIn,
  featuresOn,
  instantAt,
  type MemberRole,
  nightsBetween,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { members } from '../db/schema/auth.ts'
import type { nightAuditRuns } from '../db/schema/night-audit.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import type { Tx } from '../folios/context.ts'
import { type BookingHotel, readBookingHotel } from '../reservations/context.ts'
import {
  type Access,
  can,
  effectiveRules,
  propertyScope,
  requireFeature,
} from '../tenancy/access.ts'
import { hotelArchived, hotelNotFound } from '../tenancy/errors.ts'
import { noPermission, READ_ONLY, RUN_ONLY } from './errors.ts'

export type Reader = Pick<Database, 'select' | 'execute'>
export type AuditDb = Pick<Database, 'transaction' | 'select' | 'execute' | 'update' | 'insert'>
export type RunRow = typeof nightAuditRuns.$inferSelect

// Options a request or test passes: the clock and the development switch (NIGHT_AUDIT_ANY_TIME).
export type AuditClock = { now?: Date | undefined; anyTime?: boolean | undefined }

export const canRead = (access: Access) =>
  can(access, 'night_audit.run') || can(access, 'leakage.view')

export function requireAuditRead(access: Access): void {
  requireFeature(access, 'front_desk')
  if (!canRead(access)) throw noPermission(READ_ONLY)
}

export function requireAuditRun(access: Access): void {
  requireFeature(access, 'front_desk')
  if (!can(access, 'night_audit.run')) throw noPermission(RUN_ONLY)
}

export const auditHotel = (db: Pick<Database, 'select'>, access: Access, propertyId: string) =>
  readBookingHotel(db, access, propertyId)

// Lock step 2, exclusively: start and roll wait for in-flight desk transactions (FOR SHARE) and
// nothing on the date starts after them.
export async function lockHotel(tx: Tx, access: Access, propertyId: string) {
  const [row] = await tx
    .select({
      id: properties.id,
      name: properties.name,
      businessDate: properties.businessDate,
      liveSince: properties.liveSince,
      archivedAt: properties.archivedAt,
      timeZone: properties.timeZone,
      entityId: properties.entityId,
      entityName: entities.name,
    })
    .from(properties)
    .innerJoin(entities, eq(entities.id, properties.entityId))
    .where(and(eq(properties.id, propertyId), propertyScope(access)))
    .for('update', { of: properties })
  if (!row) throw hotelNotFound()
  if (row.archivedAt) throw hotelArchived()
  return row
}

// When the audit for a business date opens, and whether it is open now: from 23:00 that day in the
// hotel's time zone, at once when the date is behind the calendar, any time with the switch on.
export function openingOf(
  hotel: Pick<BookingHotel, 'businessDate' | 'timeZone'>,
  clock: AuditClock = {},
) {
  const now = clock.now ?? new Date()
  const opensAt = instantAt(hotel.businessDate, '23:00', hotel.timeZone)
  const calendar = calendarDateIn(hotel.timeZone, now)
  const daysBehind = Math.max(0, nightsBetween(hotel.businessDate, calendar))
  return {
    opensAt,
    calendar,
    daysBehind,
    open: Boolean(clock.anyTime) || now >= opensAt || calendar > hotel.businessDate,
  }
}

export const nextDay = (date: string) => addDays(date, 1)

// The starter's access, for what the job writes on their behalf (postings name them, as a person's
// own posting would): their own role and rules, narrowed to the run's one hotel. A starter removed
// since keeps no permissions; the job's writes check none (the run was authorised at Run).
export async function starterAccess(db: Pick<Database, 'select'>, run: RunRow): Promise<Access> {
  const [member] = await db
    .select({ role: members.role })
    .from(members)
    .where(
      and(eq(members.id, run.startedByMemberId), eq(members.organizationId, run.organizationId)),
    )
  const role = (member?.role ?? 'viewer') as MemberRole
  return {
    organizationId: run.organizationId,
    userId: run.startedByUserId,
    userName: run.startedByName,
    memberId: run.startedByMemberId,
    role,
    allProperties: false,
    propertyIds: [run.propertyId],
    rules: await effectiveRules(db, run.organizationId, role),
    features: featuresOn(new Map(), true),
    deviceId: run.deviceId,
  }
}
