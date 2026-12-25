// The rooms check-in and the walk-in offer, built the same way so both lists read and rank alike
// (bug report P3-8): a room whose in-house guest leaves today shows dirty (free tonight, not ready
// yet), each room carries its open fault (P2-10), and compareRoomOptions puts faults last, then
// Inspected, Clean, Dirty.
import { compareRoomOptions, type RoomFault, type RoomOption } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { faultsByRoom } from '../maintenance/faults.ts'
import type { HotelRoom } from '../tape-chart/hotel-rooms.ts'

export type DueOut = { room_id: string; first_name: string; last_name: string }

// Rooms whose checked-in guest leaves on the business date, with that guest's name.
export async function dueOutRooms(
  db: Pick<Database, 'execute'>,
  propertyId: string,
  businessDate: string,
): Promise<Map<string, DueOut>> {
  const dueOut = await db.execute<DueOut>(sql`
    select s.room_id, g.first_name, g.last_name from stays s join guests g on g.id = s.guest_id
    where s.property_id = ${propertyId}::uuid and s.status = 'checked_in'
      and s.departure = ${businessDate}::date and s.room_id is not null`)
  return new Map(dueOut.rows.map((row) => [row.room_id, row]))
}

export async function deskRoomContext(
  db: Pick<Database, 'select' | 'execute'>,
  scope: { organizationId: string; propertyId: string },
  businessDate: string,
) {
  const [leaving, faults] = await Promise.all([
    dueOutRooms(db, scope.propertyId, businessDate),
    faultsByRoom(db, scope),
  ])
  return { leaving, faults }
}

export function deskRoomOption(
  room: HotelRoom,
  context: { leaving: Map<string, DueOut>; faults: Map<string, RoomFault> },
): RoomOption {
  return {
    id: room.id,
    number: room.number,
    floor: room.floor,
    features: room.features,
    connectsTo: room.connectsTo,
    accessible: room.accessible,
    status: context.leaving.has(room.id) && room.status !== 'dirty' ? 'dirty' : room.status,
    fault: context.faults.get(room.id) ?? null,
  }
}

// The rooms given, as options, in the order the desk offers them.
export const rankedDeskRooms = (
  rooms: readonly HotelRoom[],
  context: { leaving: Map<string, DueOut>; faults: Map<string, RoomFault> },
) =>
  rooms.map((room) => deskRoomOption(room, context)).sort((a, b) => compareRoomOptions(a, b, true))
