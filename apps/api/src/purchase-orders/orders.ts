// Purchase orders (spec: "Purchase order", "Statuses", "Cancel", "Close"): raised by
// `purchase_order.raise` at a hotel they work at, for one of its stores and one of the group's
// suppliers. A draft is changed only by its raiser. Submit numbers it (PO-VI-0001). Nobody approves
// their own order (stage-6 test fixes, D42): the owner's, within their limit, is approved at once and
// self-approved (decision 0041); anyone else's asks one approver at the hotel whose limit covers the
// total (GM, then finance, group admin, owner; never the raiser),
// approval kind `purchase_order`, answered in the inbox with a PIN (limit and state re-checked at
// the yes). A decline, a withdrawal or the 30-day expiry returns it to draft.
import { createHash } from 'node:crypto'
import {
  CANCELLABLE_STATUSES,
  type CreatePurchaseOrderInput,
  calendarDateIn,
  createPurchaseOrderSchema,
  dec,
  lineValue,
  type OrderFieldsInput,
  orderNumber,
  orderTotal,
  type PurchaseOrderDetail,
  type UpdatePurchaseOrderInput,
  updatePurchaseOrderSchema,
} from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { approversFor } from '../approvals/eligibility.ts'
import {
  ownerSelfApproves,
  recordSelfApproval,
  selfApprovedMark,
} from '../approvals/owner-self-approval.ts'
import { recordAudit, recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { approvals } from '../db/schema/approvals.ts'
import { suppliers } from '../db/schema/payables.ts'
import { purchaseOrderLines, purchaseOrders } from '../db/schema/purchase-orders.ts'
import { stockItems, storeItems } from '../db/schema/stores.ts'
import { properties } from '../db/schema/tenancy.ts'
import { loadStore } from '../stores/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  findOrder,
  loadOrderHotel,
  lockOrder,
  type OrderHotel,
  type OrderLineRow,
  type OrderRow,
  orderLines,
  type Reader,
  receivedByLine,
  requireRaise,
  type Tx,
  takeNumber,
  withinOwnLimit,
} from './context.ts'
import {
  idempotencyConflict,
  itemNotInStore,
  noOrderApprover,
  noPermission,
  orderChanged,
  orderNotCancellable,
  orderNotClosable,
  orderNotDraft,
  storeNotFound,
  supplierArchived,
  supplierNotFound,
} from './errors.ts'
import { orderView, shownStatus } from './view.ts'

type Db = Pick<Database, 'select' | 'execute' | 'transaction'>
export const ORDER_PERMISSION = 'purchase_order.approve' as const

// Asks the approver in the inbox, inside the submit's transaction (router: approvals.requestApproval).
export type RequestApproval = (
  tx: Tx,
  orderId: string,
  approverMemberId: string,
  idempotencyKey: string,
) => Promise<unknown>

// --- Checking what is entered ---------------------------------------------------------------------

type CleanLine = {
  storeItemId: string
  itemName: string
  category: OrderLineRow['category']
  purchaseUnit: string
  issueUnit: string
  perPurchase: string
  quantity: string
  price: string
  value: string
}
type Clean = { hotel: OrderHotel; storeName: string; supplierName: string; lines: CleanLine[] }

async function activeSupplier(db: Reader, access: Access, supplierId: string) {
  const [supplier] = await db
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, access.organizationId)))
  if (!supplier) throw supplierNotFound()
  if (supplier.archivedAt) throw supplierArchived(supplier.name)
  return supplier
}

// The store's active items named on the lines, else refused with the item's name.
async function storeLines(
  db: Reader,
  storeId: string,
  lines: readonly { storeItemId: string; quantity: string; price: string }[],
): Promise<CleanLine[]> {
  const ids = lines.map((l) => l.storeItemId)
  const found = await db
    .select({
      id: storeItems.id,
      storeId: storeItems.storeId,
      removedAt: storeItems.removedAt,
      name: stockItems.name,
      category: stockItems.category,
      archivedAt: stockItems.archivedAt,
      purchaseUnit: stockItems.purchaseUnit,
      issueUnit: stockItems.issueUnit,
      perPurchase: stockItems.perPurchase,
    })
    .from(storeItems)
    .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
    .where(inArray(storeItems.id, ids))
  return lines.map((line) => {
    const item = found.find((f) => f.id === line.storeItemId)
    if (!item || item.storeId !== storeId) throw itemNotInStore()
    if (item.removedAt || item.archivedAt) throw itemNotInStore(item.name)
    return {
      storeItemId: item.id,
      itemName: item.name,
      category: item.category,
      purchaseUnit: item.purchaseUnit,
      issueUnit: item.issueUnit,
      perPurchase: dec(item.perPurchase).toFixed(3),
      quantity: dec(line.quantity).toFixed(3),
      price: dec(line.price).toFixed(2),
      value: lineValue(line.quantity, line.price),
    }
  })
}

async function cleanOrder(db: Reader, access: Access, fields: OrderFieldsInput): Promise<Clean> {
  const hotel = await loadOrderHotel(db, access, fields.propertyId)
  const store = await loadStore(db, access, fields.storeId, { active: true })
  if (store.propertyId !== hotel.id) throw storeNotFound()
  const supplier = await activeSupplier(db, access, fields.supplierId)
  const lines = await storeLines(db, store.id, fields.lines)
  return { hotel, storeName: store.name, supplierName: supplier.name, lines }
}

async function writeLines(tx: Tx, access: Access, orderId: string, lines: CleanLine[]) {
  await tx.insert(purchaseOrderLines).values(
    lines.map((line, index) => ({
      organizationId: access.organizationId,
      orderId,
      lineNo: index + 1,
      ...line,
    })),
  )
}

const audited = (clean: Clean, total: string) => ({
  hotelName: clean.hotel.name,
  storeName: clean.storeName,
  supplierName: clean.supplierName,
  total,
  lines: clean.lines.map((l) => ({
    item: l.itemName,
    quantity: l.quantity,
    unit: l.purchaseUnit,
    price: l.price,
    value: l.value,
  })),
})

// --- Drafts ----------------------------------------------------------------------------------------

async function byKey(db: Reader, access: Access, key: string) {
  const [row] = await db
    .select()
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.organizationId, access.organizationId),
        eq(purchaseOrders.idempotencyKey, key),
      ),
    )
  if (row && row.raisedByMemberId !== access.memberId) throw idempotencyConflict()
  return row
}

export async function createOrder(
  db: Db,
  access: Access,
  raw: CreatePurchaseOrderInput,
): Promise<PurchaseOrderDetail> {
  requireRaise(access)
  const input = createPurchaseOrderSchema.parse(raw)
  const replay = await byKey(db, access, input.idempotencyKey)
  if (replay) return orderView(db, access, replay.id)
  const clean = await cleanOrder(db, access, input)
  const total = orderTotal(clean.lines)
  try {
    const id = await db.transaction(async (tx) => {
      const hotel = await loadOrderHotel(tx, access, input.propertyId, { hold: true })
      const [made] = await tx
        .insert(purchaseOrders)
        .values({
          organizationId: access.organizationId,
          propertyId: hotel.id,
          storeId: input.storeId,
          supplierId: input.supplierId,
          orderDate: calendarDateIn(hotel.timeZone),
          expectedDate: input.expectedDate ?? null,
          note: input.note || null,
          total,
          raisedByMemberId: access.memberId,
          raisedByName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning({ id: purchaseOrders.id })
      if (!made) throw orderChanged()
      await writeLines(tx, access, made.id, clean.lines)
      await recordAudit(tx, access, {
        action: 'purchase_order.created',
        entityType: 'purchase_order',
        entityId: made.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: audited(clean, total),
      })
      return made.id
    })
    return orderView(db, access, id)
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await byKey(db, access, input.idempotencyKey)
      if (again) return orderView(db, access, again.id)
    }
    throw error
  }
}

// The raiser's draft FOR UPDATE (after its hotel), made a draft again if its request lapsed.
async function lockDraft(tx: Tx, access: Access, orderId: string, version?: number) {
  const order = await lockOrder(tx, access.organizationId, orderId)
  if (!(access.allProperties || access.propertyIds.includes(order.propertyId))) throw orderChanged()
  if (version !== undefined && order.version !== version) throw orderChanged()
  const status = await shownStatus(tx, order)
  if (status !== 'draft') throw orderNotDraft(status)
  if (order.raisedByMemberId !== access.memberId) {
    throw noPermission(`Only ${order.raisedByName}, who raised it, changes this draft.`)
  }
  if (order.status === 'pending_approval') {
    const [revived] = await tx
      .update(purchaseOrders)
      .set({ status: 'draft', approvalId: null, approverMemberId: null, approverName: null })
      .where(eq(purchaseOrders.id, order.id))
      .returning()
    return revived ?? order
  }
  return order
}

export async function updateOrder(
  db: Db,
  access: Access,
  raw: UpdatePurchaseOrderInput,
): Promise<PurchaseOrderDetail> {
  requireRaise(access)
  const input = updatePurchaseOrderSchema.parse(raw)
  const current = await findOrder(db, access, input.orderId)
  if (current.propertyId !== input.propertyId) throw storeNotFound()
  const clean = await cleanOrder(db, access, input)
  const total = orderTotal(clean.lines)
  await db.transaction(async (tx) => {
    const hotel = await loadOrderHotel(tx, access, current.propertyId, { hold: true })
    const draft = await lockDraft(tx, access, input.orderId, input.version)
    const was = await orderLines(tx, draft.id)
    await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, draft.id))
    await tx
      .update(purchaseOrders)
      .set({
        storeId: input.storeId,
        supplierId: input.supplierId,
        expectedDate: input.expectedDate ?? null,
        note: input.note || null,
        total,
        version: draft.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(purchaseOrders.id, draft.id))
    await writeLines(tx, access, draft.id, clean.lines)
    await recordAudit(tx, access, {
      action: 'purchase_order.changed',
      entityType: 'purchase_order',
      entityId: draft.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      // The whole draft as it was, so the trail shows what each change replaced.
      before: {
        storeId: draft.storeId,
        supplierId: draft.supplierId,
        expectedDate: draft.expectedDate,
        note: draft.note,
        total: dec(draft.total).toFixed(2),
        lines: was.map((l) => ({
          item: l.itemName,
          quantity: l.quantity,
          unit: l.purchaseUnit,
          price: l.price,
          value: l.value,
        })),
      },
      after: audited(clean, total),
    })
  })
  return orderView(db, access, input.orderId)
}

// --- Submit and approval ---------------------------------------------------------------------------

// What an approval binds to: the order as it was asked for.
export function orderBinding(order: OrderRow, lines: OrderLineRow[]): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        id: order.id,
        supplierId: order.supplierId,
        storeId: order.storeId,
        total: dec(order.total).toFixed(2),
        lines: lines.map((l) => [
          l.storeItemId,
          dec(l.quantity).toFixed(3),
          dec(l.price).toFixed(2),
        ]),
      }),
    )
    .digest('hex')
}

export async function submitOrder(
  db: Db,
  access: Access,
  input: { orderId: string; version: number; idempotencyKey: string },
  request: RequestApproval,
): Promise<PurchaseOrderDetail> {
  requireRaise(access)
  const current = await findOrder(db, access, input.orderId)
  // A double tap: the first submit already moved it on from this version.
  if (
    current.version === input.version + 1 &&
    current.raisedByMemberId === access.memberId &&
    (current.status === 'approved' || current.status === 'pending_approval')
  ) {
    return orderView(db, access, current.id)
  }
  await db.transaction(async (tx) => {
    const hotel = await loadOrderHotel(tx, access, current.propertyId, { hold: true })
    const draft = await lockDraft(tx, access, input.orderId, input.version)
    const lines = await orderLines(tx, draft.id)
    // Checked again now: the supplier or an item may have gone since the draft was saved.
    const supplier = await activeSupplier(tx, access, draft.supplierId)
    await storeLines(tx, draft.storeId, lines)
    const number =
      draft.number ??
      orderNumber(hotel.prefix, await takeNumber(tx, access, hotel.id, 'purchase_order'))
    const total = dec(draft.total).toFixed(2)
    const now = new Date()
    // Decision 0041 and D42: only the owner approves their own order, and only within their limit.
    const within = ownerSelfApproves(access) && withinOwnLimit(access, total)
    await tx
      .update(purchaseOrders)
      .set({
        number,
        status: within ? 'approved' : 'pending_approval',
        declinedByName: null,
        declineComment: null,
        ...(within
          ? { approverMemberId: access.memberId, approverName: access.userName, approvedAt: now }
          : {}),
        version: draft.version + 1,
        updatedAt: now,
      })
      .where(eq(purchaseOrders.id, draft.id))
    await recordAudit(tx, access, {
      action: 'purchase_order.submitted',
      entityType: 'purchase_order',
      entityId: draft.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: { number, supplierName: supplier.name, total, withinLimit: within },
    })
    if (within) {
      await recordAudit(tx, access, {
        action: 'purchase_order.approved',
        entityType: 'purchase_order',
        entityId: draft.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: {
          number,
          supplierName: supplier.name,
          total,
          approverName: access.userName,
          ...selfApprovedMark,
        },
      })
      await recordSelfApproval(tx, access, {
        kind: 'purchase_order',
        kindLabel: 'Purchase order',
        entityType: 'purchase_order',
        entityId: draft.id,
        reference: number,
        amount: total,
        hotel: {
          id: hotel.id,
          name: hotel.name,
          businessDate: hotel.businessDate,
          live: hotel.live,
        },
      })
      return
    }
    const found = await approversFor(
      tx,
      { organizationId: access.organizationId, propertyId: hotel.id },
      ORDER_PERMISSION,
      total,
      access.memberId,
      'credit',
    )
    const approver = found.approvers[0]
    if (!approver) throw noOrderApprover(hotel.name, total)
    await request(tx, draft.id, approver.memberId, input.idempotencyKey)
  })
  return orderView(db, access, input.orderId)
}

// --- Approval kind hooks (approvals/service.ts) ----------------------------------------------------

// The order's hotel FOR SHARE, then the order FOR UPDATE: before any approval row.
export async function lockOrderForAnswer(tx: Tx, organizationId: string, orderId: string) {
  const [peek] = await tx
    .select({ propertyId: purchaseOrders.propertyId })
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, orderId), eq(purchaseOrders.organizationId, organizationId)))
  if (peek) {
    await tx
      .select({ id: properties.id })
      .from(properties)
      .where(eq(properties.id, peek.propertyId))
      .for('share')
  }
  return lockOrder(tx, organizationId, orderId)
}

export async function markOrderSent(
  tx: Tx,
  orderId: string,
  approval: { id: string; approverMemberId: string; approverName: string },
): Promise<void> {
  await tx
    .update(purchaseOrders)
    .set({
      approvalId: approval.id,
      approverMemberId: approval.approverMemberId,
      approverName: approval.approverName,
      updatedAt: new Date(),
    })
    .where(eq(purchaseOrders.id, orderId))
}

// The approver's yes: the order as asked, still waiting on this request, is approved.
export async function applyOrderApproval(
  tx: Tx,
  access: Access,
  row: { id: string; actionKey: string; bindingHash: string },
): Promise<void> {
  const order = await lockOrder(tx, access.organizationId, row.actionKey)
  if (order.status !== 'pending_approval' || order.approvalId !== row.id) throw orderChanged()
  if (orderBinding(order, await orderLines(tx, order.id)) !== row.bindingHash) throw orderChanged()
  const now = new Date()
  await tx
    .update(purchaseOrders)
    .set({
      status: 'approved',
      approverMemberId: access.memberId,
      approverName: access.userName,
      approvedAt: now,
      version: order.version + 1,
      updatedAt: now,
    })
    .where(eq(purchaseOrders.id, order.id))
  const [hotel] = await tx
    .select({ businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, order.propertyId))
  await recordAudit(tx, access, {
    action: 'purchase_order.approved',
    entityType: 'purchase_order',
    entityId: order.id,
    propertyId: order.propertyId,
    businessDate: hotel?.businessDate ?? null,
    approverMemberId: access.memberId,
    after: {
      number: order.number,
      total: dec(order.total).toFixed(2),
      raisedByName: order.raisedByName,
      approverName: access.userName,
      approvalId: row.id,
    },
  })
}

// Declined (with the approver's words) or withdrawn: the order is a draft again.
export async function orderBackToDraft(
  tx: Tx,
  access: Access,
  orderId: string,
  declined: { comment: string } | null,
): Promise<void> {
  const order = await lockOrder(tx, access.organizationId, orderId)
  if (order.status !== 'pending_approval') return
  await tx
    .update(purchaseOrders)
    .set({
      status: 'draft',
      approvalId: null,
      approverMemberId: null,
      approverName: null,
      ...(declined ? { declinedByName: access.userName, declineComment: declined.comment } : {}),
      version: order.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(purchaseOrders.id, order.id))
  if (declined) {
    await recordAudit(tx, access, {
      action: 'purchase_order.declined',
      entityType: 'purchase_order',
      entityId: order.id,
      propertyId: order.propertyId,
      reason: declined.comment,
      after: { status: 'draft', number: order.number, total: dec(order.total).toFixed(2) },
    })
  }
}

// The approvals.expire job: an order whose request expired is a draft again (the job holds the
// order FOR UPDATE).
export async function expireOrder(tx: Tx, organizationId: string, orderId: string): Promise<void> {
  const [order] = await tx
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, orderId), eq(purchaseOrders.organizationId, organizationId)))
  if (order?.status !== 'pending_approval') return
  await tx
    .update(purchaseOrders)
    .set({
      status: 'draft',
      approvalId: null,
      approverMemberId: null,
      approverName: null,
      version: order.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(purchaseOrders.id, order.id))
  await recordSystemAudit(
    tx,
    organizationId,
    {
      action: 'purchase_order.changed',
      entityType: 'purchase_order',
      entityId: order.id,
      propertyId: order.propertyId,
      reason: 'Approval expired',
      before: { status: 'pending_approval' },
      after: { status: 'draft', number: order.number },
    },
    'Approvals',
  )
}

// --- Cancel and close --------------------------------------------------------------------------------

async function withdrawOpen(tx: Tx, access: Access, order: OrderRow, reason: string) {
  if (!order.approvalId) return
  const [open] = await tx
    .update(approvals)
    .set({ status: 'cancelled', draft: null, reason, updatedAt: new Date() })
    .where(
      and(
        eq(approvals.id, order.approvalId),
        inArray(approvals.status, ['pending', 'approved']),
        isNull(approvals.usedAt),
      ),
    )
    .returning({ id: approvals.id, businessDate: approvals.businessDate })
  if (!open) return
  await recordAudit(tx, access, {
    action: 'approval.cancelled',
    entityType: 'approval',
    entityId: open.id,
    propertyId: order.propertyId,
    businessDate: open.businessDate,
    reason,
    before: { status: 'pending' },
    after: { status: 'cancelled', approverName: order.approverName },
  })
}

// Cancel an order with nothing received, with a reason; a waiting approval is withdrawn with it.
export async function cancelOrder(
  db: Db,
  access: Access,
  input: { orderId: string; reason: string },
): Promise<PurchaseOrderDetail> {
  requireRaise(access)
  const current = await findOrder(db, access, input.orderId)
  await db.transaction(async (tx) => {
    const hotel = await loadOrderHotel(tx, access, current.propertyId, {
      hold: true,
      archivedToo: true,
    })
    const order = await lockOrder(tx, access.organizationId, input.orderId)
    if (!CANCELLABLE_STATUSES.includes(order.status)) throw orderNotCancellable()
    const received = await receivedByLine(tx, order.id)
    if ([...received.values()].some((q) => !dec(q).isZero())) throw orderNotCancellable()
    await withdrawOpen(tx, access, order, 'Order cancelled')
    const now = new Date()
    await tx
      .update(purchaseOrders)
      .set({
        status: 'cancelled',
        cancelledAt: now,
        cancelledByName: access.userName,
        cancelReason: input.reason,
        version: order.version + 1,
        updatedAt: now,
      })
      .where(eq(purchaseOrders.id, order.id))
    await recordAudit(tx, access, {
      action: 'purchase_order.cancelled',
      entityType: 'purchase_order',
      entityId: order.id,
      propertyId: order.propertyId,
      businessDate: hotel.businessDate,
      reason: input.reason,
      before: { status: order.status },
      after: { status: 'cancelled', number: order.number, total: dec(order.total).toFixed(2) },
    })
  })
  return orderView(db, access, input.orderId)
}

// Close a part-received order with a reason: what is still to come is not expected any more.
export async function closeOrder(
  db: Db,
  access: Access,
  input: { orderId: string; reason: string },
): Promise<PurchaseOrderDetail> {
  requireRaise(access)
  const current = await findOrder(db, access, input.orderId)
  await db.transaction(async (tx) => {
    const hotel = await loadOrderHotel(tx, access, current.propertyId, {
      hold: true,
      archivedToo: true,
    })
    const order = await lockOrder(tx, access.organizationId, input.orderId)
    if (order.status !== 'partially_received') throw orderNotClosable(order.status)
    const now = new Date()
    await tx
      .update(purchaseOrders)
      .set({
        status: 'closed',
        closedAt: now,
        closedByName: access.userName,
        closeReason: input.reason,
        version: order.version + 1,
        updatedAt: now,
      })
      .where(eq(purchaseOrders.id, order.id))
    await recordAudit(tx, access, {
      action: 'purchase_order.closed',
      entityType: 'purchase_order',
      entityId: order.id,
      propertyId: order.propertyId,
      businessDate: hotel.businessDate,
      reason: input.reason,
      before: { status: order.status },
      after: { status: 'closed', number: order.number },
    })
  })
  return orderView(db, access, input.orderId)
}
