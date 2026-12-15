// Purchase orders and receiving (spec: docs/specs/stage-5-purchase-orders.md). An order belongs to a
// hotel and one of its stores, to one of the group's suppliers; its lines are items stocked in that
// store, rewritten while it is a draft. A goods received note (GRN) belongs to its order and hotel
// and is append-only (the migration's trigger), as are its lines, which keep what the average cost
// was before and after. Numbers are per hotel from `procurement_counters`.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, calendarDate, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { ledgerJournals } from './ledger.ts'
import { suppliers } from './payables.ts'
import { stockCategoryEnum, storeItems, stores } from './stores.ts'
import { entities, properties } from './tenancy.ts'

export const purchaseOrderStatusEnum = pgEnum('purchase_order_status', [
  'draft',
  'pending_approval',
  'approved',
  'sent',
  'partially_received',
  'received',
  'closed',
  'cancelled',
])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })
const quantity = () => numeric({ precision: 14, scale: 3, mode: 'string' })
const unitCost = () => numeric({ precision: 14, scale: 4, mode: 'string' })
const ofHotel = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')

// The next order and GRN number per hotel ("PO-VI-0001", "GRN-VI-0001"); requisitions and transfers
// too (brick 11: "RQ-VI-0001", "TR-VI-0001").
export const procurementCounters = pgTable(
  'procurement_counters',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    kind: text().notNull(),
    nextNumber: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('procurement_counters_unique').on(t.propertyId, t.kind),
    index().on(t.organizationId),
    ofHotel('procurement_counters_property_fk', t),
    check(
      'procurement_counters_kind',
      sql`${t.kind} in ('purchase_order', 'goods_receipt', 'requisition', 'transfer')`,
    ),
  ],
)

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    storeId: uuid().notNull(),
    supplierId: uuid().notNull(),
    // Given on submit.
    number: text(),
    status: purchaseOrderStatusEnum().notNull().default('draft'),
    // The calendar date it was raised (Lagos), and the date the supplier is expected: document dates
    // printed on the order, not the business date (receipts and bills carry that).
    orderDate: calendarDate().notNull(),
    expectedDate: calendarDate(),
    note: text(),
    total: amount().notNull(),
    currency: currency(),
    // Member ids carry no keys and names are snapshots (decision 0018: a member can leave the group
    // while the orders they raised or approved stay). `members` has no (organization_id, id) key.
    raisedByMemberId: uuid().notNull(),
    raisedByName: text().notNull(),
    // The request it waits for, or was approved by. No key, as bills.approval_id: `approvals` has no
    // (organization_id, id) key to point a composite key at (decision 0018).
    approvalId: uuid(),
    approverMemberId: uuid(),
    approverName: text(),
    approvedAt: timestamptz(),
    declinedByName: text(),
    declineComment: text(),
    sentAt: timestamptz(),
    sentMethod: text(),
    sentByName: text(),
    cancelledAt: timestamptz(),
    cancelledByName: text(),
    cancelReason: text(),
    closedAt: timestamptz(),
    closedByName: text(),
    // Null when it closed itself (every receipt billed).
    closeReason: text(),
    version: integer().notNull().default(1),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.status),
    index().on(t.storeId),
    index().on(t.supplierId),
    index().on(t.approvalId),
    unique('purchase_orders_organization_id_id_unique').on(t.organizationId, t.id),
    unique('purchase_orders_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    uniqueIndex('purchase_orders_number_unique')
      .on(t.propertyId, t.number)
      .where(sql`${t.number} is not null`),
    ofHotel('purchase_orders_property_fk', t),
    foreignKey({
      name: 'purchase_orders_store_fk',
      columns: [t.propertyId, t.storeId],
      foreignColumns: [stores.propertyId, stores.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'purchase_orders_supplier_fk',
      columns: [t.organizationId, t.supplierId],
      foreignColumns: [suppliers.organizationId, suppliers.id],
    }).onDelete('restrict'),
    check('purchase_orders_naira', sql`${t.currency} = 'NGN'`),
    check('purchase_orders_total', sql`${t.total} >= 0`),
    check(
      'purchase_orders_sent_method',
      sql`${t.sentMethod} is null or ${t.sentMethod} in ('email', 'print')`,
    ),
    check(
      'purchase_orders_numbered',
      sql`${t.status} in ('draft', 'cancelled') or ${t.number} is not null`,
    ),
    check(
      'purchase_orders_cancelled',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancelReason} is not null)`,
    ),
    check('purchase_orders_closed', sql`(${t.status} = 'closed') = (${t.closedAt} is not null)`),
  ],
)

// What is ordered: an item of the order's store, in its purchase unit at a price per purchase unit.
// The item's name and units are kept as ordered.
export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: id(),
    organizationId: organizationId(),
    orderId: uuid().notNull(),
    lineNo: integer().notNull(),
    storeItemId: uuid().notNull(),
    itemName: text().notNull(),
    category: stockCategoryEnum().notNull(),
    purchaseUnit: text().notNull(),
    issueUnit: text().notNull(),
    perPurchase: quantity().notNull(),
    quantity: quantity().notNull(),
    price: amount().notNull(),
    value: amount().notNull(),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.orderId),
    index().on(t.storeItemId),
    unique('purchase_order_lines_item_unique').on(t.orderId, t.storeItemId),
    unique('purchase_order_lines_organization_id_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'purchase_order_lines_order_fk',
      columns: [t.organizationId, t.orderId],
      foreignColumns: [purchaseOrders.organizationId, purchaseOrders.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'purchase_order_lines_store_item_fk',
      columns: [t.organizationId, t.storeItemId],
      foreignColumns: [storeItems.organizationId, storeItems.id],
    }).onDelete('restrict'),
    check('purchase_order_lines_quantity', sql`${t.quantity} > 0 and ${t.perPurchase} > 0`),
    check('purchase_order_lines_price', sql`${t.price} >= 0 and ${t.value} >= 0`),
    check('purchase_order_lines_naira', sql`${t.currency} = 'NGN'`),
  ],
)

// A goods received note: one delivery against one order, with its delivery note photo, received
// with the receiver's PIN, dated the hotel's business date. Never changed.
export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    // The hotel's company when received, whose ledger the receipt posts to.
    entityId: uuid().notNull(),
    storeId: uuid().notNull(),
    orderId: uuid().notNull(),
    supplierId: uuid().notNull(),
    number: text().notNull(),
    businessDate: calendarDate().notNull(),
    // Σ received quantity × ordered price, each line rounded once.
    value: amount().notNull(),
    currency: currency(),
    deliveryNote: text(),
    photoKey: text().notNull(),
    photoContentType: text().notNull(),
    overReason: text(),
    // No key, as raised_by_member_id on the order (decision 0018).
    receivedByMemberId: uuid().notNull(),
    receivedByName: text().notNull(),
    deviceId: uuid(),
    journalId: uuid(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.businessDate),
    index().on(t.orderId),
    index().on(t.supplierId),
    unique('goods_receipts_organization_id_id_unique').on(t.organizationId, t.id),
    unique('goods_receipts_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    unique('goods_receipts_number_unique').on(t.propertyId, t.number),
    ofHotel('goods_receipts_property_fk', t),
    foreignKey({
      name: 'goods_receipts_order_fk',
      columns: [t.organizationId, t.orderId],
      foreignColumns: [purchaseOrders.organizationId, purchaseOrders.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'goods_receipts_store_fk',
      columns: [t.propertyId, t.storeId],
      foreignColumns: [stores.propertyId, stores.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'goods_receipts_supplier_fk',
      columns: [t.organizationId, t.supplierId],
      foreignColumns: [suppliers.organizationId, suppliers.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'goods_receipts_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'goods_receipts_journal_fk',
      columns: [t.journalId],
      foreignColumns: [ledgerJournals.id],
    }).onDelete('restrict'),
    check('goods_receipts_naira', sql`${t.currency} = 'NGN'`),
    check('goods_receipts_value', sql`${t.value} >= 0`),
  ],
)

// One line per order line received on the note: purchase units and their value at the ordered
// price, the issue units into stock, and the average cost before and after (with any revaluation of
// stock already issued below zero).
export const goodsReceiptLines = pgTable(
  'goods_receipt_lines',
  {
    id: id(),
    organizationId: organizationId(),
    receiptId: uuid().notNull(),
    orderLineId: uuid().notNull(),
    storeItemId: uuid().notNull(),
    lineNo: integer().notNull(),
    itemName: text().notNull(),
    category: stockCategoryEnum().notNull(),
    purchaseUnit: text().notNull(),
    issueUnit: text().notNull(),
    quantity: quantity().notNull(),
    issueQuantity: quantity().notNull(),
    price: amount().notNull(),
    value: amount().notNull(),
    onHandBefore: quantity().notNull(),
    averageBefore: unitCost().notNull(),
    averageAfter: unitCost().notNull(),
    revaluation: amount().notNull().default('0'),
    // Received above what was still to come on its order line.
    over: boolean().notNull().default(false),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.receiptId),
    index().on(t.orderLineId),
    unique('goods_receipt_lines_organization_id_id_unique').on(t.organizationId, t.id),
    unique('goods_receipt_lines_line_unique').on(t.receiptId, t.orderLineId),
    foreignKey({
      name: 'goods_receipt_lines_receipt_fk',
      columns: [t.organizationId, t.receiptId],
      foreignColumns: [goodsReceipts.organizationId, goodsReceipts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'goods_receipt_lines_order_line_fk',
      columns: [t.organizationId, t.orderLineId],
      foreignColumns: [purchaseOrderLines.organizationId, purchaseOrderLines.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'goods_receipt_lines_store_item_fk',
      columns: [t.organizationId, t.storeItemId],
      foreignColumns: [storeItems.organizationId, storeItems.id],
    }).onDelete('restrict'),
    check('goods_receipt_lines_quantity', sql`${t.quantity} > 0 and ${t.issueQuantity} > 0`),
    check('goods_receipt_lines_value', sql`${t.price} >= 0 and ${t.value} >= 0`),
    check('goods_receipt_lines_naira', sql`${t.currency} = 'NGN'`),
  ],
)
