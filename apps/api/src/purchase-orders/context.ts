// What every purchase order procedure does first (spec: "Permissions, limits and approvals",
// "Property scoping"): the inventory switch, the procedure's permission (raising, sending and
// closing on a personal sign-in; receiving in a PIN session too), then the order's hotel in the
// member's organization and hotels (else "not found"). Lock order everywhere: the hotel FOR SHARE,
// the store FOR UPDATE (receiving only), the order FOR UPDATE, the approval, then the store items in
// id order; so two receipts never over-receive or double an average cost.
import { dec, type Permission, PURCHASE_ORDER_READERS } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import {
  goodsReceiptLines,
  procurementCounters,
  purchaseOrderLines,
  purchaseOrders,
} from '../db/schema/purchase-orders.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { type Access, can, propertyScope, requireFeature } from '../tenancy/access.ts'
import { hotelArchived, hotelNotFound } from '../tenancy/errors.ts'
import {
  noPermission,
  orderNotFound,
  personalSignIn,
  RAISE_ONLY,
  READ_ONLY,
  RECEIVE_ONLY,
} from './errors.ts'

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
export type Reader = Pick<Database, 'select'>
export type OrderRow = typeof purchaseOrders.$inferSelect
export type OrderLineRow = typeof purchaseOrderLines.$inferSelect

function needs(access: Access, permissions: readonly Permission[], message: string): void {
  requireFeature(access, 'inventory')
  if (!permissions.some((p) => can(access, p))) throw noPermission(message)
}

export const requireRead = (access: Access) => needs(access, PURCHASE_ORDER_READERS, READ_ONLY)
export const requireReceive = (access: Access) => needs(access, ['stock.receive'], RECEIVE_ONLY)
export function requireRaise(access: Access): void {
  requireFeature(access, 'inventory')
  // A PIN session never raises (NOT_ON_SHARED_DEVICES): say what to do rather than "no permission".
  if (access.deviceId) throw personalSignIn()
  if (!can(access, 'purchase_order.raise')) throw noPermission(RAISE_ONLY)
}

// The reader's purchase_order.approve limit: null = any, '0.00' without the permission.
export const approveLimitOf = (access: Access): string | null =>
  can(access, 'purchase_order.approve') ? access.rules['purchase_order.approve'].limit : '0.00'

// Within the raiser's own limit: approved on submit. Without the permission, never (not even ₦0).
export function withinOwnLimit(access: Access, total: string): boolean {
  if (!can(access, 'purchase_order.approve')) return false
  const limit = approveLimitOf(access)
  return limit === null || dec(total).lessThanOrEqualTo(limit)
}

export type OrderHotel = {
  id: string
  name: string
  prefix: string
  businessDate: string
  timeZone: string
  entityId: string
  entityName: string
  live: boolean
}

// A hotel the member works at, not archived. `hold` keeps it FOR SHARE until the transaction ends.
export async function loadOrderHotel(
  db: Reader | Tx,
  access: Access,
  propertyId: string,
  options: { hold?: boolean; archivedToo?: boolean } = {},
): Promise<OrderHotel> {
  const query = db
    .select({
      id: properties.id,
      name: properties.name,
      prefix: properties.bookingPrefix,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
      entityId: properties.entityId,
      entityName: entities.name,
      liveSince: properties.liveSince,
      archivedAt: properties.archivedAt,
    })
    .from(properties)
    .innerJoin(entities, eq(entities.id, properties.entityId))
    .where(and(eq(properties.id, propertyId), propertyScope(access)))
  const [row] = options.hold ? await query.for('share', { of: properties }) : await query
  if (!row) throw hotelNotFound()
  if (row.archivedAt && !options.archivedToo) throw hotelArchived()
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    businessDate: row.businessDate,
    timeZone: row.timeZone,
    entityId: row.entityId,
    entityName: row.entityName,
    live: row.liveSince !== null,
  }
}

// An order in the member's organization and hotels, else "not found".
export async function findOrder(db: Reader, access: Access, orderId: string): Promise<OrderRow> {
  const [row] = await db
    .select()
    .from(purchaseOrders)
    .where(
      and(eq(purchaseOrders.id, orderId), eq(purchaseOrders.organizationId, access.organizationId)),
    )
  if (!row) throw orderNotFound()
  if (!(access.allProperties || access.propertyIds.includes(row.propertyId))) throw orderNotFound()
  return row
}

// The order row FOR UPDATE (after its hotel, and its store when receiving).
export async function lockOrder(tx: Tx, organizationId: string, orderId: string) {
  const [row] = await tx
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, orderId), eq(purchaseOrders.organizationId, organizationId)))
    .for('update')
  if (!row) throw orderNotFound()
  return row
}

export async function orderLines(db: Reader, orderId: string): Promise<OrderLineRow[]> {
  return db
    .select()
    .from(purchaseOrderLines)
    .where(eq(purchaseOrderLines.orderId, orderId))
    .orderBy(asc(purchaseOrderLines.lineNo))
}

// What has been received on each line of an order, in purchase units (read under the order's lock
// when receiving).
export async function receivedByLine(db: Reader, orderId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({
      lineId: purchaseOrderLines.id,
      received: sql<string>`coalesce(sum(${goodsReceiptLines.quantity}), 0)::text`,
    })
    .from(purchaseOrderLines)
    .leftJoin(goodsReceiptLines, eq(goodsReceiptLines.orderLineId, purchaseOrderLines.id))
    .where(eq(purchaseOrderLines.orderId, orderId))
    .groupBy(purchaseOrderLines.id)
  return new Map(rows.map((r) => [r.lineId, dec(r.received).toFixed(3)]))
}

// The hotel's next order or receipt number, under its counter row's lock (a failed write gives it
// back with the transaction).
export async function takeNumber(
  tx: Tx,
  access: Access,
  propertyId: string,
  kind: 'purchase_order' | 'goods_receipt' | 'requisition' | 'transfer',
): Promise<number> {
  const [row] = await tx
    .insert(procurementCounters)
    .values({ organizationId: access.organizationId, propertyId, kind, nextNumber: 2 })
    .onConflictDoUpdate({
      target: [procurementCounters.propertyId, procurementCounters.kind],
      set: { nextNumber: sql`${procurementCounters.nextNumber} + 1`, updatedAt: new Date() },
    })
    .returning({ next: procurementCounters.nextNumber })
  return (row?.next ?? 2) - 1
}
