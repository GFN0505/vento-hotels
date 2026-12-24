// housekeeping.inspections (spec: docs/specs/stage-2-inspections.md): the hotel's rooms this shift
// that an attendant marked done (to inspect), sent back by an inspection, or already inspected, each
// with its checklist for the inspector to go through. Bounded by the hotel's rooms (as the board).
// No guest names leave the server: only whether an arrival is due today.
import {
  type BoardInput,
  boardInputSchema,
  checklistKindOf,
  type InspectionRoom,
  type Inspections,
  orderInspections,
} from '@vento/shared'
import { and, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { ownerSelfApproves } from '../approvals/owner-self-approval.ts'
import type { Database } from '../db/client.ts'
import { members, users } from '../db/schema/auth.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { stays } from '../db/schema/reservations.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { isArrivalToCome } from '../front-desk/arrivals.ts'
import { loadBookingHotel } from '../reservations/context.ts'
import { type Access, requireFeature, requirePermission } from '../tenancy/access.ts'
import { occupancyByRoom } from './board.ts'
import { carryOverClean } from './carry-over.ts'
import { checklistsFor } from './checklists.ts'
import { INSPECT_ONLY } from './inspect.ts'

const attendant = alias(members, 'attendant')
const attendantUser = alias(users, 'attendant_user')
const inspector = alias(members, 'inspector')
const inspectorUser = alias(users, 'inspector_user')

export async function getInspections(
  db: Pick<Database, 'select' | 'transaction'>,
  access: Access,
  input: BoardInput,
): Promise<Inspections> {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'housekeeping.inspect', INSPECT_ONLY)
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const D = hotel.businessDate
  // Every room clean and not inspected is on the list (round 2, D49), not only this shift's Done.
  await carryOverClean(db, access, hotel)
  const rows = await db
    .select({
      id: assignments.id,
      roomId: assignments.roomId,
      status: assignments.status,
      doneAt: assignments.doneAt,
      inspectedAt: assignments.inspectedAt,
      failCount: assignments.failCount,
      failItems: assignments.failItems,
      failNote: assignments.failNote,
      attendantId: assignments.attendantMemberId,
      attendantName: attendantUser.name,
      inspectorName: inspectorUser.name,
      number: rooms.number,
      floor: rooms.floor,
      roomTypeId: rooms.roomTypeId,
      roomTypeName: roomTypes.name,
      housekeepingStatus: rooms.housekeepingStatus,
    })
    .from(assignments)
    .innerJoin(rooms, eq(rooms.id, assignments.roomId))
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .innerJoin(attendant, eq(attendant.id, assignments.attendantMemberId))
    .innerJoin(attendantUser, eq(attendantUser.id, attendant.userId))
    .leftJoin(inspector, eq(inspector.id, assignments.inspectedByMemberId))
    .leftJoin(inspectorUser, eq(inspectorUser.id, inspector.userId))
    .where(
      and(
        eq(assignments.organizationId, scope.organizationId),
        eq(assignments.propertyId, scope.propertyId),
        eq(assignments.businessDate, D),
        isNull(rooms.archivedAt),
        // Done but dirty again since (a check-out after the clean): nothing to inspect yet, as the
        // board and Home count it (isDueForInspection).
        sql`not (${assignments.status} = 'done' and ${rooms.housekeepingStatus} <> 'clean')`,
        or(
          inArray(assignments.status, ['done', 'inspected', 'reclean']),
          // Restarted after a fail: still worth seeing under Sent back.
          sql`${assignments.failCount} > 0`,
        ),
      ),
    )
  const roomIds = rows.map((row) => row.roomId)
  const [stayRows, lists] = roomIds.length
    ? await Promise.all([
        db
          .select({
            roomId: stays.roomId,
            status: stays.status,
            arrival: stays.arrival,
            departure: stays.departure,
          })
          .from(stays)
          .where(
            and(
              eq(stays.organizationId, scope.organizationId),
              eq(stays.propertyId, scope.propertyId),
              inArray(stays.roomId, roomIds),
              inArray(stays.status, ['confirmed', 'checked_in']),
              lte(stays.arrival, D),
              gte(stays.departure, D),
            ),
          ),
        checklistsFor(db, scope, [...new Set(rows.map((row) => row.roomTypeId))]),
      ])
    : [[], new Map()]
  const occupancy = occupancyByRoom(stayRows, D)
  const arriving = new Set(
    stayRows
      .filter((stay) => isArrivalToCome(stay, D) && stay.departure > D)
      .map((stay) => stay.roomId),
  )

  const list: InspectionRoom[] = rows.map((row) => {
    const state = occupancy.get(row.roomId) ?? 'vacant'
    const kind = checklistKindOf(state)
    return {
      assignmentId: row.id,
      roomId: row.roomId,
      number: row.number,
      floor: row.floor,
      roomTypeName: row.roomTypeName,
      status: row.status,
      // Only clean, inspected and dirty are stored (a check on rooms).
      housekeepingStatus: row.housekeepingStatus as InspectionRoom['housekeepingStatus'],
      occupancy: state,
      arrivalToday: arriving.has(row.roomId),
      attendant: { id: row.attendantId, name: row.attendantName },
      doneAt: row.doneAt?.toISOString() ?? null,
      checklist: { kind, items: lists.get(row.roomTypeId)?.[kind] ?? [] },
      fails: row.failCount,
      last:
        row.inspectedAt && row.inspectorName
          ? {
              by: row.inspectorName,
              at: row.inspectedAt.toISOString(),
              items: row.failItems ?? [],
              note: row.failNote,
            }
          : null,
      // The owner may pass their own work (D41), so it isn't held back for someone else.
      own: row.attendantId === access.memberId && !ownerSelfApproves(access),
    }
  })
  return {
    hotel: { id: hotel.id, name: hotel.name, businessDate: D, timeZone: hotel.timeZone },
    inspector: { id: access.memberId, name: access.userName },
    rooms: orderInspections(list),
  }
}
