// housekeeping.board (spec: docs/specs/stage-2-room-status-board.md): every active room of one hotel
// with its stored housekeeping status, out of order tonight, and its front office state derived from
// stays on the business date. Three small queries, bounded by the hotel's rooms (not paginated, like
// the tape chart). Nothing about guests leaves the server: the board needs no names. Brick 2 adds
// this shift's assignments and the hotel's attendants with their load (stage-2-assign-rooms.md).
import { ORPCError } from '@orpc/server'
import {
  type AssignmentStatus,
  type Board,
  type BoardInput,
  type BoardOccupancy,
  boardInputSchema,
  compareRoomNumbers,
  TAPE_CHART_READERS,
} from '@vento/shared'
import { and, eq, gt, gte, inArray, isNotNull, lte } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { members, users } from '../db/schema/auth.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { stays } from '../db/schema/reservations.ts'
import { roomOutOfOrder, roomTypes } from '../db/schema/rooms.ts'
import { faultsByRoom } from '../maintenance/faults.ts'
import { loadBookingHotel } from '../reservations/context.ts'
import { lateChecks } from '../room-checks/due.ts'
import { hotelRooms } from '../tape-chart/hotel-rooms.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { hotelAttendants } from './attendants.ts'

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
  const [allRooms, types, stayRows, periods, assigned, staff, faults] = await Promise.all([
    hotelRooms(db, scope, { connections: false }),
    db
      .select({
        id: roomTypes.id,
        code: roomTypes.code,
        name: roomTypes.name,
        credits: roomTypes.cleaningCredits,
      })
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
    db
      .select({
        id: assignments.id,
        roomId: assignments.roomId,
        attendantId: assignments.attendantMemberId,
        attendantName: users.name,
        status: assignments.status,
        credits: assignments.credits,
        startedAt: assignments.startedAt,
        doneAt: assignments.doneAt,
        dndAt: assignments.dndAt,
        fails: assignments.failCount,
      })
      .from(assignments)
      .innerJoin(members, eq(members.id, assignments.attendantMemberId))
      .innerJoin(users, eq(users.id, members.userId))
      .where(
        and(
          eq(assignments.organizationId, scope.organizationId),
          eq(assignments.propertyId, scope.propertyId),
          eq(assignments.businessDate, D),
        ),
      ),
    hotelAttendants(db, scope),
    faultsByRoom(db, scope),
  ])
  // Brick 8: supervisors and GMs see a check not done 30 minutes after its time.
  const late =
    can(access, 'housekeeping.assign') || can(access, 'room_discrepancy.resolve')
      ? await lateChecks(db, scope, hotel)
      : []

  const occupancy = occupancyByRoom(stayRows, D)
  const typeOf = new Map(types.map((type) => [type.id, type]))
  const outOf = new Map(periods.map((period) => [period.roomId, period]))
  const assignmentOf = new Map(assigned.map((row) => [row.roomId, row]))
  const shown = new Set(allRooms.map((room) => room.id))
  return {
    hotel: { id: hotel.id, name: hotel.name, businessDate: D, timeZone: hotel.timeZone },
    can: {
      status: can(access, 'room.status'),
      setUpRooms: can(access, 'rooms.setup'),
      assign: can(access, 'housekeeping.assign'),
      inspect: can(access, 'housekeeping.inspect'),
    },
    attendants: attendantsOf(
      staff,
      // An archived room's assignment stays in history, off the board and off the load.
      assigned.filter((row) => shown.has(row.roomId)),
      new Map(allRooms.map((room) => [room.id, room.floor])),
    ),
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
          credits: type?.credits ?? '1.0',
          fault: faults.get(room.id) ?? null,
          assignment: assignmentFor(assignmentOf.get(room.id)),
        }
      })
      .sort((a, b) => a.floor - b.floor || compareRoomNumbers(a.number, b.number)),
    lateChecks: late,
  }
}

type AssignedRow = {
  id: string
  roomId: string
  attendantId: string
  attendantName: string
  status: AssignmentStatus
  credits: string
  startedAt: Date | null
  doneAt: Date | null
  dndAt: Date | null
  fails: number
}

function assignmentFor(row: AssignedRow | undefined): Board['rooms'][number]['assignment'] {
  if (!row) return null
  return {
    id: row.id,
    attendantId: row.attendantId,
    attendantName: row.attendantName,
    status: row.status,
    credits: row.credits,
    startedAt: row.startedAt?.toISOString() ?? null,
    doneAt: row.doneAt?.toISOString() ?? null,
    dndAt: row.dndAt?.toISOString() ?? null,
    fails: row.fails,
  }
}

// Each attendant with their rooms, credits, done and floors this shift: people with rooms first
// (most first), then the rest by name. Someone with rooms who no longer works here is still shown.
function attendantsOf(
  staff: { id: string; name: string }[],
  assigned: AssignedRow[],
  floorOf: Map<string, number>,
): Board['attendants'] {
  const byId = new Map<string, Board['attendants'][number]>()
  for (const person of staff) {
    byId.set(person.id, {
      ...person,
      works: true,
      rooms: 0,
      done: 0,
      credits: '0.0',
      floors: [],
      fails: 0,
    })
  }
  for (const row of assigned) {
    const entry = byId.get(row.attendantId) ?? {
      id: row.attendantId,
      name: row.attendantName,
      works: false,
      rooms: 0,
      done: 0,
      credits: '0.0',
      floors: [],
      fails: 0,
    }
    entry.rooms += 1
    entry.fails += row.fails
    if (row.status === 'done' || row.status === 'inspected') entry.done += 1
    // Credits are tenths: add them as whole tenths so no float creeps in.
    entry.credits = tenths(toTenths(entry.credits) + toTenths(row.credits))
    const floor = floorOf.get(row.roomId)
    if (floor !== undefined && !entry.floors.includes(floor)) entry.floors.push(floor)
    byId.set(row.attendantId, entry)
  }
  return [...byId.values()]
    .map((entry) => ({ ...entry, floors: entry.floors.sort((a, b) => a - b) }))
    .sort((a, b) => b.rooms - a.rooms || a.name.localeCompare(b.name))
}

// numeric(3,1) values are exact tenths, so whole-number sums are exact; no decimal library needed
// for a workload count (it is not money).
const toTenths = (value: string) => Math.round(Number(value) * 10)
const tenths = (value: number) => `${Math.floor(value / 10)}.${value % 10}`

// Each room's front office state on the business date, from its checked-in and arriving stays (the
// attendant's rooms read it the same way).
export function occupancyByRoom(
  stayRows: readonly {
    roomId: string | null
    status: string
    arrival: string
    departure: string
  }[],
  D: string,
): Map<string, BoardOccupancy> {
  const occupancy = new Map<string, BoardOccupancy>()
  for (const stay of stayRows) {
    if (!stay.roomId) continue
    const state = occupancyOf(stay, D)
    const current = occupancy.get(stay.roomId) ?? 'vacant'
    if (state && RANK[state] > RANK[current]) occupancy.set(stay.roomId, state)
  }
  return occupancy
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
