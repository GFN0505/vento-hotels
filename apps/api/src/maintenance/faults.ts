// The wrench (spec: docs/specs/stage-2-work-orders.md, flow 6): each room of a hotel with a work
// order not resolved yet, with its first one (urgent first, then the oldest) and how many more. One
// small query on the work orders' status index; the housekeeping board, the front desk lists and
// the tape chart read it beside their rooms.
import { FAULT_STATUSES, type RoomFault, workOrderNumber } from '@vento/shared'
import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import { workOrders } from '../db/schema/maintenance.ts'
import type { Reader } from '../reservations/context.ts'

export async function faultsByRoom(
  db: Reader,
  scope: { organizationId: string; propertyId: string },
): Promise<Map<string, RoomFault>> {
  const rows = await db
    .select({
      roomId: workOrders.roomId,
      number: workOrders.number,
      title: workOrders.title,
    })
    .from(workOrders)
    .where(
      and(
        eq(workOrders.organizationId, scope.organizationId),
        eq(workOrders.propertyId, scope.propertyId),
        inArray(workOrders.status, [...FAULT_STATUSES]),
        isNotNull(workOrders.roomId),
      ),
    )
    // urgent sorts after normal in the enum, so descending puts it first.
    .orderBy(desc(workOrders.priority), asc(workOrders.reportedAt), asc(workOrders.number))
  const faults = new Map<string, RoomFault>()
  for (const row of rows) {
    if (!row.roomId) continue
    const first = faults.get(row.roomId)
    if (first) first.more += 1
    else faults.set(row.roomId, { number: workOrderNumber(row.number), title: row.title, more: 0 })
  }
  return faults
}
