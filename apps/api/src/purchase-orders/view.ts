// Reading purchase orders (spec: "Pages"): a hotel's orders, newest first, filtered by status and
// paginated; one order with its lines (ordered, received, to come), receipts (with their photo and
// bill) and what the reader may do; and what New order offers (the hotel's stores and their items,
// below-reorder first; the group's active suppliers). Prices and receipt values show to anyone who
// may read orders; on hand and average cost never show here (brick 9's rule).
import {
  CANCELLABLE_STATUSES,
  dec,
  isBelowReorder,
  type ListPurchaseOrdersInput,
  listPurchaseOrdersSchema,
  type OrderOptions,
  type PurchaseOrderDetail,
  type PurchaseOrderList,
  RECEIVABLE_STATUSES,
  toAmount,
  toCome,
} from '@vento/shared'
import { and, asc, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { approvals } from '../db/schema/approvals.ts'
import { ledgerJournals } from '../db/schema/ledger.ts'
import { bills, suppliers } from '../db/schema/payables.ts'
import {
  goodsReceiptLines,
  goodsReceipts,
  purchaseOrderLines,
  purchaseOrders,
} from '../db/schema/purchase-orders.ts'
import { stockItems, storeItems, stores } from '../db/schema/stores.ts'
import { onHandOf } from '../stores/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  approveLimitOf,
  findOrder,
  loadOrderHotel,
  type OrderRow,
  orderLines,
  type Reader,
  receivedByLine,
  requireRaise,
  requireRead,
} from './context.ts'

// Whether the order's approval request is still open (an expired one leaves it a draft again,
// which the expiry job also writes).
export async function openApproval(db: Reader, order: OrderRow, now = new Date()) {
  if (order.status !== 'pending_approval' || !order.approvalId) return null
  const [row] = await db.select().from(approvals).where(eq(approvals.id, order.approvalId))
  if (row?.status !== 'pending' || row.expiresAt.getTime() <= now.getTime()) return null
  return row
}

export async function shownStatus(db: Reader, order: OrderRow): Promise<OrderRow['status']> {
  if (order.status !== 'pending_approval') return order.status
  return (await openApproval(db, order)) ? 'pending_approval' : 'draft'
}

const raises = (access: Access) => can(access, 'purchase_order.raise') && !access.deviceId

export async function listOrders(
  db: Reader,
  access: Access,
  raw: ListPurchaseOrdersInput,
): Promise<PurchaseOrderList> {
  requireRead(access)
  const input = listPurchaseOrdersSchema.parse(raw)
  const hotel = await loadOrderHotel(db, access, input.propertyId, { archivedToo: true })
  const where = and(
    eq(purchaseOrders.organizationId, access.organizationId),
    eq(purchaseOrders.propertyId, hotel.id),
    input.status ? eq(purchaseOrders.status, input.status) : undefined,
  )
  const [total] = await db.select({ n: count() }).from(purchaseOrders).where(where)
  const rows = await db
    .select({
      id: purchaseOrders.id,
      number: purchaseOrders.number,
      status: purchaseOrders.status,
      supplierName: suppliers.name,
      storeName: stores.name,
      orderDate: purchaseOrders.orderDate,
      expectedDate: purchaseOrders.expectedDate,
      total: purchaseOrders.total,
      raisedByName: purchaseOrders.raisedByName,
      lines: sql<number>`(select count(*)::int from ${purchaseOrderLines} l where l.order_id = ${purchaseOrders.id})`,
    })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .innerJoin(stores, eq(stores.id, purchaseOrders.storeId))
    .where(where)
    .orderBy(desc(purchaseOrders.createdAt), desc(purchaseOrders.id))
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize)
  return {
    items: rows.map((r) => ({ ...r, total: toAmount(r.total), lines: Number(r.lines) })),
    page: input.page,
    pageSize: input.pageSize,
    total: total?.n ?? 0,
    hotelName: hotel.name,
    can: { raise: raises(access) },
  }
}

async function receiptsOf(db: Reader, orderId: string): Promise<PurchaseOrderDetail['receipts']> {
  const rows = await db
    .select({ receipt: goodsReceipts, journalNumber: ledgerJournals.number })
    .from(goodsReceipts)
    .leftJoin(ledgerJournals, eq(ledgerJournals.id, goodsReceipts.journalId))
    .where(eq(goodsReceipts.orderId, orderId))
    .orderBy(asc(goodsReceipts.createdAt))
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.receipt.id)
  const lines = await db
    .select()
    .from(goodsReceiptLines)
    .where(inArray(goodsReceiptLines.receiptId, ids))
    .orderBy(asc(goodsReceiptLines.lineNo))
  const billed = await db
    .select({
      id: bills.id,
      receiptId: bills.goodsReceiptId,
      invoice: bills.supplierInvoiceNumber,
      status: bills.status,
    })
    .from(bills)
    .where(and(inArray(bills.goodsReceiptId, ids), ne(bills.status, 'void')))
  return rows.map(({ receipt, journalNumber }) => {
    const bill = billed.find((b) => b.receiptId === receipt.id)
    return {
      id: receipt.id,
      number: receipt.number,
      businessDate: receipt.businessDate,
      value: toAmount(receipt.value),
      receivedByName: receipt.receivedByName,
      deliveryNote: receipt.deliveryNote,
      overReason: receipt.overReason,
      journalNumber: journalNumber ?? null,
      lines: lines
        .filter((l) => l.receiptId === receipt.id)
        .map((l) => ({
          name: l.itemName,
          quantity: dec(l.quantity).toFixed(3),
          purchaseUnit: l.purchaseUnit,
          price: toAmount(l.price),
          value: toAmount(l.value),
          over: l.over,
        })),
      bill: bill ? { id: bill.id, supplierInvoiceNumber: bill.invoice, status: bill.status } : null,
    }
  })
}

export async function orderView(
  db: Reader,
  access: Access,
  orderId: string,
): Promise<PurchaseOrderDetail> {
  requireRead(access)
  const order = await findOrder(db, access, orderId)
  const hotel = await loadOrderHotel(db, access, order.propertyId, { archivedToo: true })
  const [store] = await db
    .select({ name: stores.name })
    .from(stores)
    .where(eq(stores.id, order.storeId))
  const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, order.supplierId))
  const lines = await orderLines(db, order.id)
  const received = await receivedByLine(db, order.id)
  const receipts = await receiptsOf(db, order.id)
  const open = await openApproval(db, order)
  const status = await shownStatus(db, order)
  const nothingIn = [...received.values()].every((q) => dec(q).isZero())
  const raiser = raises(access)
  return {
    id: order.id,
    number: order.number,
    status,
    version: order.version,
    propertyId: order.propertyId,
    hotelName: hotel.name,
    storeId: order.storeId,
    storeName: store?.name ?? '',
    supplierId: order.supplierId,
    supplier: {
      name: supplier?.name ?? '',
      email: supplier?.email ?? null,
      archived: Boolean(supplier?.archivedAt),
    },
    orderDate: order.orderDate,
    expectedDate: order.expectedDate,
    note: order.note,
    total: toAmount(order.total),
    lines: lines.map((l) => {
      const got = received.get(l.id) ?? '0.000'
      return {
        id: l.id,
        storeItemId: l.storeItemId,
        name: l.itemName,
        purchaseUnit: l.purchaseUnit,
        issueUnit: l.issueUnit,
        perPurchase: dec(l.perPurchase).toFixed(3),
        quantity: dec(l.quantity).toFixed(3),
        price: toAmount(l.price),
        value: toAmount(l.value),
        received: got,
        toCome: status === 'closed' || status === 'cancelled' ? '0.000' : toCome(l.quantity, got),
      }
    }),
    receipts,
    raisedByName: order.raisedByName,
    approval:
      open && order.approverName
        ? { approverName: order.approverName, requestedAt: open.requestedAt.toISOString() }
        : null,
    approvedByName: order.approvedAt ? order.approverName : null,
    declined:
      status === 'draft' && order.declinedByName && order.declineComment
        ? { byName: order.declinedByName, comment: order.declineComment }
        : null,
    sent:
      order.sentAt && order.sentMethod && order.sentByName
        ? {
            method: order.sentMethod === 'email' ? 'email' : 'print',
            byName: order.sentByName,
            at: order.sentAt.toISOString(),
          }
        : null,
    cancelReason: order.cancelReason,
    closeReason: order.closeReason,
    closedByName: order.closedByName,
    myLimit: approveLimitOf(access),
    can: {
      edit: raiser && status === 'draft' && order.raisedByMemberId === access.memberId,
      submit: raiser && status === 'draft' && order.raisedByMemberId === access.memberId,
      send: raiser && ['approved', 'sent', 'partially_received'].includes(status),
      receive: can(access, 'stock.receive') && RECEIVABLE_STATUSES.includes(status),
      cancel: raiser && CANCELLABLE_STATUSES.includes(status) && nothingIn,
      close: raiser && status === 'partially_received',
    },
  }
}

// What New order offers at a hotel: its active stores with their active items (below reorder
// level first, the storekeeper's cue) and the group's active suppliers.
export async function orderOptions(
  db: Reader,
  access: Access,
  propertyId: string,
): Promise<OrderOptions> {
  requireRaise(access)
  const hotel = await loadOrderHotel(db, access, propertyId)
  const items = await db
    .select({
      storeId: stores.id,
      storeName: stores.name,
      storeItemId: storeItems.id,
      name: stockItems.name,
      purchaseUnit: stockItems.purchaseUnit,
      issueUnit: stockItems.issueUnit,
      perPurchase: stockItems.perPurchase,
      reorder: storeItems.reorderLevel,
      onHand: onHandOf,
    })
    .from(stores)
    .innerJoin(storeItems, eq(storeItems.storeId, stores.id))
    .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
    .where(
      and(
        eq(stores.organizationId, access.organizationId),
        eq(stores.propertyId, hotel.id),
        isNull(stores.archivedAt),
        isNull(storeItems.removedAt),
        isNull(stockItems.archivedAt),
      ),
    )
    .orderBy(asc(stores.name), asc(sql`lower(${stockItems.name})`))
  const storeIds = [...new Set(items.map((i) => i.storeId))]
  const list = await db
    .select({ id: suppliers.id, name: suppliers.name, email: suppliers.email })
    .from(suppliers)
    .where(and(eq(suppliers.organizationId, access.organizationId), isNull(suppliers.archivedAt)))
    .orderBy(asc(sql`lower(${suppliers.name})`))
  return {
    propertyId: hotel.id,
    hotelName: hotel.name,
    stores: storeIds.map((id) => {
      const its = items
        .filter((i) => i.storeId === id)
        .map((i) => ({
          storeItemId: i.storeItemId,
          name: i.name,
          purchaseUnit: i.purchaseUnit,
          issueUnit: i.issueUnit,
          perPurchase: dec(i.perPurchase).toFixed(3),
          below: isBelowReorder(i.onHand, i.reorder),
        }))
        .sort((a, b) => Number(b.below) - Number(a.below))
      return { id, name: items.find((i) => i.storeId === id)?.storeName ?? '', items: its }
    }),
    suppliers: list.map((s) => ({ id: s.id, name: s.name, hasEmail: Boolean(s.email) })),
    myLimit: approveLimitOf(access),
  }
}
