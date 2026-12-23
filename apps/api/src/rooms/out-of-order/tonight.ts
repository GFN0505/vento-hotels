// "Rooms out of order" (fix brief D8): one read for the front desk, Home, housekeeping and the
// maintenance board. A room is out of order on a date when an active period covers it (from on or
// before, back in service after) and the room isn't archived, whether or not a work order put it
// there. Counted per room, so two periods on one room are one room.
import { and, eq, gt, isNull, lte } from 'drizzle-orm'
import { roomOutOfOrder, rooms } from '../../db/schema/rooms.ts'
import type { Reader } from '../context.ts'

type Scope = { organizationId: string; propertyId: string }

export async function outOfOrderOn(db: Pick<Reader, 'select'>, scope: Scope, date: string) {
  const rows = await db
    .select({
      roomId: roomOutOfOrder.roomId,
      reason: roomOutOfOrder.reason,
      reasonText: roomOutOfOrder.reasonText,
      backInService: roomOutOfOrder.backInService,
    })
    .from(roomOutOfOrder)
    .innerJoin(rooms, eq(rooms.id, roomOutOfOrder.roomId))
    .where(
      and(
        eq(roomOutOfOrder.organizationId, scope.organizationId),
        eq(roomOutOfOrder.propertyId, scope.propertyId),
        eq(roomOutOfOrder.status, 'active'),
        lte(roomOutOfOrder.fromDate, date),
        gt(roomOutOfOrder.backInService, date),
        isNull(rooms.archivedAt),
      ),
    )
  // One per room: the period that ends last.
  const byRoom = new Map<string, (typeof rows)[number]>()
  for (const row of rows) {
    const kept = byRoom.get(row.roomId)
    if (!kept || row.backInService > kept.backInService) byRoom.set(row.roomId, row)
  }
  return [...byRoom.values()]
}

export async function outOfOrderCount(
  db: Pick<Reader, 'select'>,
  scope: Scope,
  date: string,
): Promise<number> {
  return (await outOfOrderOn(db, scope, date)).length
}
