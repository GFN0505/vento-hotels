// housekeeping.board (spec: docs/specs/stage-2-room-status-board.md): every active room of one hotel
// with its stored housekeeping status, out of order tonight, and its front office state derived from
// stays on the business date. Three small queries, bounded by the hotel's rooms (not paginated, like
// the tape chart). Nothing about guests leaves the server: the board needs no names.
import { ORPCError } from '@orpc/server'
import {
  type Board,
  type BoardInput,
  type BoardOccupancy,
  boardInputSchema,
  compareRoomNumbers,
  TAPE_CHART_READERS,
} from '@vento/shared'
import { and, eq, gt, gte, inArray, isNotNull, lte } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { stays } from '../db/schema/reservations.ts'
import { roomOutOfOrder, roomTypes } from '../db/schema/rooms.ts'
import { loadBookingHotel } from '../reservations/context.ts'
import { hotelRooms } from '../tape-chart/hotel-rooms.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'

// A room can hold a due-out and an arrival on the same day: the guest still in wins, since the
// room can't be turned until they leave.
const RANK: Record<BoardOccupancy, number> = { vacant: 0, arrival: 1, stayover: 2, due_out: 3 }

export async function getBoard(
  db: Pick<Database, 'select'>,
  access: Access,
  input: BoardInput,
): Promise<Board> {
  requireFeature(access, 'housekeeping')
  if (!TAPE_CHART_READERS.some((permission) => can(access, permission))) {
    throw new ORPCError('FORBIDDEN', {
      message: "You don't have access to the room status board. Ask your GM.",
    })
  }
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const D = hotel.businessDate
  const [allRooms, types, stayRows, periods] = await Promise.all([
    hotelRooms(db, scope, { connections: false }),
    db
      .select({ id: roomTypes.id, code: roomTypes.code, name: roomTypes.name })
      .from(roomTypes)
      .where(
        and(
          eq(roomTypes.organizationId, scope.organizationId),
          eq(roomTypes.propertyId, scope.propertyId),
        ),
      ),
    // Checked in or arriving, over the business date (a stay leaving today is still in: due out).
    // No checked-in stay can be past its departure: night audit doesn't run while one is in house.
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
          isNotNull(stays.roomId),
          inArray(stays.status, ['confirmed', 'checked_in']),
          lte(stays.arrival, D),
          gte(stays.departure, D),
        ),
      ),
    db
      .select({
        roomId: roomOutOfOrder.roomId,
        reason: roomOutOfOrder.reason,
        reasonText: roomOutOfOrder.reasonText,
        backInService: roomOutOfOrder.backInService,
      })
      .from(roomOutOfOrder)
      .where(
        and(
          eq(roomOutOfOrder.organizationId, scope.organizationId),
          eq(roomOutOfOrder.propertyId, scope.propertyId),
          eq(roomOutOfOrder.status, 'active'),
          lte(roomOutOfOrder.fromDate, D),
          gt(roomOutOfOrder.backInService, D),
        ),
      ),
  ])

  const occupancy = new Map<string, BoardOccupancy>()
  for (const stay of stayRows) {
    if (!stay.roomId) continue
    const state = occupancyOf(stay, D)
    const current = occupancy.get(stay.roomId) ?? 'vacant'
    if (state && RANK[state] > RANK[current]) occupancy.set(stay.roomId, state)
  }
  const typeOf = new Map(types.map((type) => [type.id, type]))
  const outOf = new Map(periods.map((period) => [period.roomId, period]))
  return {
    hotel: { id: hotel.id, name: hotel.name, businessDate: D, timeZone: hotel.timeZone },
    can: { status: can(access, 'room.status'), setUpRooms: can(access, 'rooms.setup') },
    rooms: allRooms
      .map((room) => {
        const period = outOf.get(room.id)
        const type = typeOf.get(room.roomTypeId)
        return {
          id: room.id,
          number: room.number,
          floor: room.floor,
          roomTypeCode: type?.code ?? '',
          roomTypeName: type?.name ?? '',
          status: room.status,
          statusBy: room.statusBy,
          statusAt: room.statusAt?.toISOString() ?? null,
          occupancy: occupancy.get(room.id) ?? 'vacant',
          outOfOrder: period
            ? {
                reason: period.reason,
                reasonText: period.reasonText,
                backInService: period.backInService,
              }
            : null,
        }
      })
      .sort((a, b) => a.floor - b.floor || compareRoomNumbers(a.number, b.number)),
  }
}

// A confirmed stay counts only on its arrival day: one that arrived earlier and wasn't checked in is
// a no-show for night audit, and its room is vacant.
function occupancyOf(
  stay: { status: string; arrival: string; departure: string },
  D: string,
): BoardOccupancy | null {
  if (stay.status === 'checked_in') return stay.departure === D ? 'due_out' : 'stayover'
  return stay.arrival === D && stay.departure > D ? 'arrival' : null
}
