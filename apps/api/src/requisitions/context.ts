// What every requisition and transfer procedure does first (spec: "Permissions", "Property
// scoping"): the inventory switch, the procedure's permission, then the record's hotel in the
// member's organization and hotels (else "not found"). Lock order everywhere, as counts and
// receipts: the hotel FOR SHARE, the store FOR UPDATE, the requisition or transfer FOR UPDATE, then
// the store items in id order; so two issues can't over-issue or take a store below zero, and a
// transfer can't be received or cancelled twice.
import {
  dec,
  type Permission,
  REQUISITION_READERS,
  STOCK_VALUE_READERS,
  TRANSFER_READERS,
} from '@vento/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import {
  requisitionLines,
  requisitions,
  stockIssueLines,
  stockTransfers,
} from '../db/schema/requisitions.ts'
import { stockItems, storeItems } from '../db/schema/stores.ts'
import { onHandOf } from '../stores/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import {
  APPROVE_ONLY,
  ISSUE_ONLY,
  noPermission,
  personalSignIn,
  RAISE_ONLY,
  READ_ONLY,
  requisitionNotFound,
  TRANSFER_ONLY,
  TRANSFER_READ_ONLY,
  TRANSFER_RECEIVE_ONLY,
  transferNotFound,
} from './errors.ts'

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
export type Reader = Pick<Database, 'select' | 'execute'>
export type Db = Pick<Database, 'select' | 'execute' | 'transaction'>
export type RequisitionRow = typeof requisitions.$inferSelect
export type RequisitionLineRow = typeof requisitionLines.$inferSelect
export type TransferRow = typeof stockTransfers.$inferSelect

function needs(access: Access, permissions: readonly Permission[], message: string): void {
  requireFeature(access, 'inventory')
  if (!permissions.some((p) => can(access, p))) throw noPermission(message)
}

export const requireRead = (access: Access) => needs(access, REQUISITION_READERS, READ_ONLY)
export const requireRaise = (access: Access) => needs(access, ['requisition.raise'], RAISE_ONLY)
export const requireIssue = (access: Access) => needs(access, ['stock.issue'], ISSUE_ONLY)
export function requireApprove(access: Access): void {
  requireFeature(access, 'inventory')
  // A PIN session never approves (NOT_ON_SHARED_DEVICES): say what to do rather than "no permission".
  if (access.deviceId) throw personalSignIn()
  if (!can(access, 'requisition.approve')) throw noPermission(APPROVE_ONLY)
}
export const requireTransferRead = (access: Access) =>
  needs(access, TRANSFER_READERS, TRANSFER_READ_ONLY)
export const requireTransfer = (access: Access) => needs(access, ['stock.transfer'], TRANSFER_ONLY)
export const requireTransferReceive = (access: Access) =>
  needs(access, ['stock.transfer', 'stock.receive'], TRANSFER_RECEIVE_ONLY)

// Values (issue values, transfer values, short value) only for STOCK_VALUE_READERS (brick 9).
export const seesValues = (access: Access): boolean =>
  STOCK_VALUE_READERS.some((p) => can(access, p))

export const worksAt = (access: Access, propertyId: string): boolean =>
  access.allProperties || access.propertyIds.includes(propertyId)

// A requisition in the member's organization and hotels, else "not found".
export async function findRequisition(
  db: Pick<Database, 'select'>,
  access: Access,
  requisitionId: string,
): Promise<RequisitionRow> {
  const [row] = await db
    .select()
    .from(requisitions)
    .where(
      and(
        eq(requisitions.id, requisitionId),
        eq(requisitions.organizationId, access.organizationId),
      ),
    )
  if (!row || !worksAt(access, row.propertyId)) throw requisitionNotFound()
  return row
}

export async function lockRequisition(tx: Tx, organizationId: string, requisitionId: string) {
  const [row] = await tx
    .select()
    .from(requisitions)
    .where(and(eq(requisitions.id, requisitionId), eq(requisitions.organizationId, organizationId)))
    .for('update')
  if (!row) throw requisitionNotFound()
  return row
}

export async function linesOf(
  db: Pick<Database, 'select'>,
  requisitionId: string,
): Promise<RequisitionLineRow[]> {
  return db
    .select()
    .from(requisitionLines)
    .where(eq(requisitionLines.requisitionId, requisitionId))
    .orderBy(asc(requisitionLines.lineNo))
}

// What has been issued on each line (read under the requisition's lock when issuing).
export async function issuedByLine(
  db: Pick<Database, 'select'>,
  requisitionId: string,
): Promise<Map<string, string>> {
  const rows = await db
    .select({
      lineId: requisitionLines.id,
      issued: sql<string>`coalesce(sum(${stockIssueLines.quantity}), 0)::text`,
    })
    .from(requisitionLines)
    .leftJoin(stockIssueLines, eq(stockIssueLines.requisitionLineId, requisitionLines.id))
    .where(eq(requisitionLines.requisitionId, requisitionId))
    .groupBy(requisitionLines.id)
  return new Map(rows.map((r) => [r.lineId, dec(r.issued).toFixed(3)]))
}

// A transfer the member can see: they work at the sending or the receiving hotel.
export async function findTransfer(
  db: Pick<Database, 'select'>,
  access: Access,
  transferId: string,
): Promise<TransferRow> {
  const [row] = await db
    .select()
    .from(stockTransfers)
    .where(
      and(
        eq(stockTransfers.id, transferId),
        eq(stockTransfers.organizationId, access.organizationId),
      ),
    )
  if (!row || !(worksAt(access, row.propertyId) || worksAt(access, row.toPropertyId))) {
    throw transferNotFound()
  }
  return row
}

export async function lockTransfer(tx: Tx, organizationId: string, transferId: string) {
  const [row] = await tx
    .select()
    .from(stockTransfers)
    .where(
      and(eq(stockTransfers.id, transferId), eq(stockTransfers.organizationId, organizationId)),
    )
    .for('update')
  if (!row) throw transferNotFound()
  return row
}

export type HeldItem = {
  id: string
  storeId: string
  itemId: string
  name: string
  category: (typeof stockItems.$inferSelect)['category']
  issueUnit: string
  averageCost: string
  onHand: string
  archivedAt: Date | null
  removedAt: Date | null
}

// Store items FOR UPDATE in id order (a stable order, so two writers can't deadlock), with on hand
// and average cost as of the lock.
export async function lockItems(tx: Tx, ids: string[]): Promise<HeldItem[]> {
  if (ids.length === 0) return []
  return tx
    .select({
      id: storeItems.id,
      storeId: storeItems.storeId,
      itemId: storeItems.itemId,
      name: stockItems.name,
      category: stockItems.category,
      issueUnit: stockItems.issueUnit,
      averageCost: storeItems.averageCost,
      onHand: onHandOf,
      archivedAt: stockItems.archivedAt,
      removedAt: storeItems.removedAt,
    })
    .from(storeItems)
    .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
    .where(inArray(storeItems.id, ids))
    .orderBy(asc(storeItems.id))
    .for('update', { of: storeItems })
}

// The store's active items named, for a new requisition or transfer, in the order given.
export async function activeStoreItems(
  db: Pick<Database, 'select'>,
  storeId: string,
  ids: readonly string[],
) {
  const found = await db
    .select({
      id: storeItems.id,
      storeId: storeItems.storeId,
      itemId: storeItems.itemId,
      removedAt: storeItems.removedAt,
      name: stockItems.name,
      category: stockItems.category,
      issueUnit: stockItems.issueUnit,
      archivedAt: stockItems.archivedAt,
    })
    .from(storeItems)
    .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
    .where(inArray(storeItems.id, [...ids]))
  return ids.map((id) => {
    const item = found.find((f) => f.id === id)
    if (!item || item.storeId !== storeId) return { id, problem: 'missing' as const, item }
    if (item.removedAt || item.archivedAt) return { id, problem: 'archived' as const, item }
    return { id, problem: null, item }
  })
}
