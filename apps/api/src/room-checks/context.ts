// What every room check procedure shares (spec: docs/specs/stage-2-room-checks.md): the switches and
// permissions, the errors in the spec's words, the hotel's check times, the floors a person checks,
// and what the system said about each room at an instant.
import { ORPCError } from '@orpc/server'
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm'
import { assignments } from '../db/schema/housekeeping.ts'
import { stays } from '../db/schema/reservations.ts'
import { roomOutOfOrder, rooms } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { Reader } from '../reservations/context.ts'
import { type Access, can, requireFeature, requirePermission } from '../tenancy/access.ts'

export type Scope = { organizationId: string; propertyId: string }

export const CHECK_ONLY =
  'Room checks are for room attendants and housekeeping supervisors. Ask your GM.'
export const RESOLVE_ONLY = 'Only the GM or the owner resolves room discrepancies.'
export const TIMES_ONLY = 'Only the GM changes room check times.'

export function requireCheck(access: Access): void {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'room_check.do', CHECK_ONLY)
}

// Leakage reads them (leakage.view) and resolvers resolve them; it is Leakage's module.
export function requireDiscrepancyRead(access: Access): void {
  requireFeature(access, 'front_desk')
  if (!can(access, 'leakage.view') && !can(access, 'room_discrepancy.resolve')) {
    throw new ORPCError('FORBIDDEN', { message: RESOLVE_ONLY })
  }
}

const make = (status: 'CONFLICT' | 'NOT_FOUND' | 'FORBIDDEN', code: string, message: string) =>
  new ORPCError(status, { message, data: { code } })

export const keyUsed = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This room check was already sent.')

export const roomNotOnFloor = (floor: number) =>
  make(
    'NOT_FOUND',
    'ROOM_CHECK_ROOM',
    `A room in this check isn't on floor ${floor} at this hotel any more. Open the check again.`,
  )

export const discrepancyNotFound = () =>
  make('NOT_FOUND', 'DISCREPANCY_NOT_FOUND', "We couldn't find that room discrepancy.")

export const alreadyResolved = (name: string | null) =>
  make(
    'CONFLICT',
    'DISCREPANCY_RESOLVED',
    `${name ?? 'Someone'} already resolved this room discrepancy.`,
  )

export const ownCheck = () =>
  make(
    'FORBIDDEN',
    'DISCREPANCY_OWN_CHECK',
    'You did this room check, so someone else resolves it. Ask the GM or the owner.',
  )

// The hotel's check times, sorted.
export async function checkTimesOf(db: Reader, scope: Scope): Promise<string[]> {
  const [row] = await db
    .select({ times: properties.roomCheckTimes })
    .from(properties)
    .where(
      and(eq(properties.id, scope.propertyId), eq(properties.organizationId, scope.organizationId)),
    )
  return [...(row?.times ?? [])].sort()
}

// The floors with rooms assigned on the business date: one attendant's, or everyone's.
export async function assignedFloors(
  db: Reader,
  scope: Scope,
  businessDate: string,
  attendantMemberId?: string,
): Promise<number[]> {
  const rows = await db
    .select({ floor: rooms.floor })
    .from(assignments)
    .innerJoin(rooms, eq(rooms.id, assignments.roomId))
    .where(
      and(
        eq(assignments.organizationId, scope.organizationId),
        eq(assignments.propertyId, scope.propertyId),
        eq(assignments.businessDate, businessDate),
        isNull(rooms.archivedAt),
        attendantMemberId ? eq(assignments.attendantMemberId, attendantMemberId) : undefined,
      ),
    )
  return [...new Set(rows.map((row) => row.floor))].sort((a, b) => a - b)
}

// The rooms a check covers: every active room on the floors except those out of order tonight.
export async function roomsToCheck(
  db: Reader,
  scope: Scope,
  businessDate: string,
  floors: readonly number[],
) {
  if (!floors.length) return []
  return db
    .select({ id: rooms.id, number: rooms.number, floor: rooms.floor })
    .from(rooms)
    .where(
      and(
        eq(rooms.organizationId, scope.organizationId),
        eq(rooms.propertyId, scope.propertyId),
        inArray(rooms.floor, [...floors]),
        isNull(rooms.archivedAt),
        sql`not exists (select 1 from ${roomOutOfOrder} o where o.room_id = ${rooms.id}
          and o.status = 'active' and o.from_date <= ${businessDate}::date
          and o.back_in_service > ${businessDate}::date)`,
      ),
    )
    .orderBy(asc(rooms.floor), asc(rooms.number))
}

// Occupied in the system at instant t (spec rule 5): a stay in the room checked in at or before t
// and not checked out before t. The stay for each occupied room.
export async function occupiedAt(
  db: Reader,
  scope: Scope,
  roomIds: readonly string[],
  t: Date,
): Promise<Map<string, string>> {
  if (!roomIds.length) return new Map()
  const rows = await db
    .select({ roomId: stays.roomId, stayId: stays.id })
    .from(stays)
    .where(
      and(
        eq(stays.organizationId, scope.organizationId),
        eq(stays.propertyId, scope.propertyId),
        inArray(stays.roomId, [...roomIds]),
        inArray(stays.status, ['checked_in', 'checked_out']),
        isNotNull(stays.checkedInAt),
        lte(stays.checkedInAt, t),
        or(isNull(stays.checkedOutAt), gte(stays.checkedOutAt, t)),
      ),
    )
  const out = new Map<string, string>()
  for (const row of rows) if (row.roomId) out.set(row.roomId, row.stayId)
  return out
}

// Is anyone checked in to the room now (the skipper's room goes dirty only while still vacant).
export async function inHouseNow(db: Reader, scope: Scope, roomId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: stays.id })
    .from(stays)
    .where(
      and(
        eq(stays.organizationId, scope.organizationId),
        eq(stays.propertyId, scope.propertyId),
        eq(stays.roomId, roomId),
        eq(stays.status, 'checked_in'),
      ),
    )
    .limit(1)
  return Boolean(row)
}
