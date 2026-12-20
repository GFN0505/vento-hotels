// What housekeeping and maintenance hold open at a hotel, for the GM's Home (spec:
// docs/specs/stage-2-housekeeping-homes.md): open room discrepancies as Leakage lists them, and
// urgent work orders not resolved as the maintenance board counts them. Count-only reads on the
// (organization, property, status) indexes; the hotel's access is checked by home.hotel first.
// Null for people who can't read them.
import { WORK_ORDER_STATUSES } from '@vento/shared'
import { and, count, countDistinct, eq, gt, inArray, isNull, lte } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { workOrders } from '../db/schema/maintenance.ts'
import { roomDiscrepancies } from '../db/schema/room-checks.ts'
import { roomOutOfOrder, rooms } from '../db/schema/rooms.ts'
import { type Access, can } from '../tenancy/access.ts'

type Db = Pick<Database, 'select'>
type Scope = { organizationId: string; propertyId: string }

// Open discrepancies are read on Leakage (room-checks/context.ts requireDiscrepancyRead).
export const readsDiscrepancies = (access: Access) =>
  access.features.includes('housekeeping') &&
  access.features.includes('front_desk') &&
  (can(access, 'leakage.view') || can(access, 'room_discrepancy.resolve'))

// The maintenance board (maintenance/context.ts requireManage).
export const readsWorkOrders = (access: Access) =>
  access.features.includes('housekeeping') && can(access, 'work_order.manage')

// Not resolved yet: the board's Open, Assigned and In progress columns (columnOf in @vento/shared).
const NOT_RESOLVED = WORK_ORDER_STATUSES.filter(
  (status) => status !== 'resolved' && status !== 'closed',
)

export async function openDiscrepancies(db: Db, access: Access, scope: Scope) {
  if (!readsDiscrepancies(access)) return null
  const [row] = await db
    .select({ n: count() })
    .from(roomDiscrepancies)
    .where(
      and(
        eq(roomDiscrepancies.organizationId, scope.organizationId),
        eq(roomDiscrepancies.propertyId, scope.propertyId),
        eq(roomDiscrepancies.status, 'open'),
      ),
    )
  return row?.n ?? 0
}

export async function urgentWorkOrders(db: Db, access: Access, scope: Scope) {
  if (!readsWorkOrders(access)) return null
  const [row] = await db
    .select({ n: count() })
    .from(workOrders)
    .where(
      and(
        eq(workOrders.organizationId, scope.organizationId),
        eq(workOrders.propertyId, scope.propertyId),
        eq(workOrders.priority, 'urgent'),
        inArray(workOrders.status, NOT_RESOLVED),
      ),
    )
  return row?.n ?? 0
}

// Rooms out of order on a date (an active period covering it), as the front desk's Tonight counts.
export async function outOfOrderOn(db: Db, scope: Scope, date: string): Promise<number> {
  const [row] = await db
    .select({ n: countDistinct(roomOutOfOrder.roomId) })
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
  return row?.n ?? 0
}
