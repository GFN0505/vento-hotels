// housekeeping.myRooms (spec: docs/specs/stage-2-attendant-rooms.md): the caller's rooms for this
// shift (the hotel's business date), in the order to work them (plan ⚑ 6, shift.ts in
// @vento/shared), each with what kind of clean it is and its checklist. The phone keeps a copy for
// when the connection drops. No guest names leave the server: only whether an arrival is due today
// and whether a stayover's guest is a VIP.
import {
  type BoardInput,
  boardInputSchema,
  checklistKindOf,
  type MyRooms,
  orderShiftRooms,
  type ShiftRoom,
  shiftGroup,
} from '@vento/shared'
import { and, asc, eq, gt, gte, inArray, isNull, lte } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Database } from '../db/client.ts'
import { members, users } from '../db/schema/auth.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { guests, stays } from '../db/schema/reservations.ts'
import { roomOutOfOrder, rooms, roomTypes } from '../db/schema/rooms.ts'
import { isArrivalToCome } from '../front-desk/arrivals.ts'
import { itemsOf } from '../minibar/items.ts'
import { loadBookingHotel } from '../reservations/context.ts'
import { type Access, can, requireFeature, requirePermission } from '../tenancy/access.ts'
import { occupancyByRoom } from './board.ts'
import { checklistsFor } from './checklists.ts'

const inspector = alias(members, 'inspector')
const inspectorUser = alias(users, 'inspector_user')

export const CLEAN_ONLY =
  'Only room attendants and housekeeping supervisors work rooms from My rooms. Ask your supervisor.'

export async function getMyRooms(
  db: Pick<Database, 'select'>,
  access: Access,
  input: BoardInput,
): Promise<MyRooms> {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'housekeeping.clean', CLEAN_ONLY)
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const D = hotel.businessDate
  const mine = await db
    .select({
      id: assignments.id,
      roomId: assignments.roomId,
      status: assignments.status,
      credits: assignments.credits,
      startedAt: assignments.startedAt,
      doneAt: assignments.doneAt,
      dndAt: assignments.dndAt,
      inspectedAt: assignments.inspectedAt,
      inspectorName: inspectorUser.name,
      failCount: assignments.failCount,
      failItems: assignments.failItems,
      failNote: assignments.failNote,
      number: rooms.number,
      floor: rooms.floor,
      roomTypeId: rooms.roomTypeId,
      roomTypeName: roomTypes.name,
      housekeepingStatus: rooms.housekeepingStatus,
    })
    .from(assignments)
    .innerJoin(rooms, eq(rooms.id, assignments.roomId))
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .leftJoin(inspector, eq(inspector.id, assignments.inspectedByMemberId))
    .leftJoin(inspectorUser, eq(inspectorUser.id, inspector.userId))
    .where(
      and(
        eq(assignments.organizationId, scope.organizationId),
        eq(assignments.propertyId, scope.propertyId),
        eq(assignments.businessDate, D),
        eq(assignments.attendantMemberId, access.memberId),
        // An archived room's assignment stays in history, off the list (as on the board).
        isNull(rooms.archivedAt),
      ),
    )
  const roomIds = mine.map((row) => row.roomId)
  const [stayRows, periods, lists, leftToday] = roomIds.length
    ? await Promise.all([
        db
          .select({
            id: stays.id,
            roomId: stays.roomId,
            status: stays.status,
            arrival: stays.arrival,
            departure: stays.departure,
            vip: guests.vip,
          })
          .from(stays)
          .innerJoin(guests, eq(guests.id, stays.guestId))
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
        db
          .select({ roomId: roomOutOfOrder.roomId })
          .from(roomOutOfOrder)
          .where(
            and(
              eq(roomOutOfOrder.organizationId, scope.organizationId),
              eq(roomOutOfOrder.propertyId, scope.propertyId),
              inArray(roomOutOfOrder.roomId, roomIds),
              eq(roomOutOfOrder.status, 'active'),
              lte(roomOutOfOrder.fromDate, D),
              gt(roomOutOfOrder.backInService, D),
            ),
          ),
        checklistsFor(db, scope, [...new Set(mine.map((row) => row.roomTypeId))]),
        // Brick 10: guests who checked out on the business date, for the minibar card.
        db
          .select({ id: stays.id, roomId: stays.roomId })
          .from(stays)
          .where(
            and(
              eq(stays.organizationId, scope.organizationId),
              eq(stays.propertyId, scope.propertyId),
              inArray(stays.roomId, roomIds),
              eq(stays.status, 'checked_out'),
              eq(stays.checkedOutBusinessDate, D),
            ),
          )
          .orderBy(asc(stays.checkedOutAt)),
      ])
    : [[], [], new Map(), []]

  const occupancy = occupancyByRoom(stayRows, D)
  const arriving = new Set(
    stayRows
      .filter((stay) => isArrivalToCome(stay, D) && stay.departure > D)
      .map((stay) => stay.roomId),
  )
  // A VIP still in the room (stayover or due out).
  const vip = new Set(
    stayRows.filter((stay) => stay.status === 'checked_in' && stay.vip).map((stay) => stay.roomId),
  )
  const outOfOrder = new Set(periods.map((period) => period.roomId))
  // The minibar's guest: the one in the room, else the last to leave it today (brick 10).
  const guestIn = new Map<string, NonNullable<ShiftRoom['guest']>>()
  for (const stay of leftToday) {
    if (stay.roomId) guestIn.set(stay.roomId, { stayId: stay.id, left: true })
  }
  for (const stay of stayRows) {
    if (stay.status === 'checked_in' && stay.roomId) {
      guestIn.set(stay.roomId, { stayId: stay.id, left: false })
    }
  }
  const canPost = can(access, 'minibar.post') && access.features.includes('front_desk')
  const prices = canPost ? await itemsOf(db, scope, true) : []

  const list = mine.map((row) => {
    const state = occupancy.get(row.roomId) ?? 'vacant'
    const kind = checklistKindOf(state)
    const facts = {
      assignmentId: row.id,
      roomId: row.roomId,
      number: row.number,
      floor: row.floor,
      roomTypeName: row.roomTypeName,
      credits: row.credits,
      status: row.status,
      // Only clean, inspected and dirty are stored (a check on rooms).
      housekeepingStatus: row.housekeepingStatus as ShiftRoom['housekeepingStatus'],
      occupancy: state,
      arrivalToday: arriving.has(row.roomId),
      vip: vip.has(row.roomId),
      outOfOrder: outOfOrder.has(row.roomId),
      startedAt: row.startedAt?.toISOString() ?? null,
      doneAt: row.doneAt?.toISOString() ?? null,
      dndAt: row.dndAt?.toISOString() ?? null,
      checklist: { kind, items: lists.get(row.roomTypeId)?.[kind] ?? [] },
      sentBack: sentBackOf(row),
      guest: guestIn.get(row.roomId) ?? null,
    }
    return { ...facts, group: shiftGroup(facts) }
  })
  return {
    hotel: { id: hotel.id, name: hotel.name, businessDate: D, timeZone: hotel.timeZone },
    attendant: { id: access.memberId, name: access.userName },
    rooms: orderShiftRooms(list),
    minibar: {
      canPost,
      items: prices.map((item) => ({
        id: item.id,
        name: item.name,
        price: item.price,
        taxCategory: item.taxCategory as 'beverage' | 'food',
      })),
    },
  }
}

// What the inspection found, while the room is being cleaned again (brick 4): gone once it is done.
function sentBackOf(row: {
  status: ShiftRoom['status']
  failCount: number
  failItems: string[] | null
  failNote: string | null
  inspectedAt: Date | null
  inspectorName: string | null
}): ShiftRoom['sentBack'] {
  if (row.status !== 'reclean' && row.status !== 'in_progress') return null
  if (!row.failCount || !row.inspectedAt || row.failItems === null) return null
  return {
    items: row.failItems,
    note: row.failNote,
    by: row.inspectorName ?? '',
    at: row.inspectedAt.toISOString(),
    times: row.failCount,
  }
}
