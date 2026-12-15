// Stores, items and stock counts (spec: docs/specs/stage-5-stores.md). A store belongs to a hotel;
// items are the group's (no hotel); a store item is an item stocked in one store, with its levels
// and average cost. Quantity on hand is never stored: it is the sum of the store item's movements,
// which are append-only (the migration's trigger) and corrected by reversing rows. A count belongs to
// its store and hotel; its lines keep what was counted, expected, the difference and its value.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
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
import { amount, archivedAt, calendarDate, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { ledgerJournals } from './ledger.ts'
import { entities, properties } from './tenancy.ts'

export const storeKindEnum = pgEnum('store_kind', [
  'main',
  'kitchen',
  'bar',
  'housekeeping',
  'engineering',
  'fuel',
])
export const stockCategoryEnum = pgEnum('stock_category', [
  'food',
  'beverage',
  'guest_supplies',
  'cleaning',
  'engineering',
  'fuel',
])
// Brick 10 adds receipts; brick 11 issues and transfers out and in.
export const stockMovementKindEnum = pgEnum('stock_movement_kind', [
  'opening',
  'count',
  'receipt',
  'issue',
  'transfer_out',
  'transfer_in',
])
export const stockCountStatusEnum = pgEnum('stock_count_status', [
  'pending_approval',
  'posted',
  'cancelled',
])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })
// numeric(14,3) in issue units; numeric(14,4) for a cost per issue unit.
const quantity = () => numeric({ precision: 14, scale: 3, mode: 'string' })
const unitCost = () => numeric({ precision: 14, scale: 4, mode: 'string' })
const ofHotel = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')

export const stores = pgTable(
  'stores',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    kind: storeKindEnum().notNull(),
    name: text().notNull(),
    archivedAt: archivedAt(),
    archiveReason: text(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    ofHotel('stores_property_fk', t),
    unique('stores_organization_id_id_unique').on(t.organizationId, t.id),
    unique('stores_property_id_id_unique').on(t.propertyId, t.id),
    uniqueIndex('stores_active_name_unique')
      .on(t.propertyId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('stores_name', sql`char_length(${t.name}) between 2 and 60`),
  ],
)

export const stockItems = pgTable(
  'stock_items',
  {
    id: id(),
    organizationId: organizationId(),
    name: text().notNull(),
    category: stockCategoryEnum().notNull(),
    purchaseUnit: text().notNull(),
    issueUnit: text().notNull(),
    // Issue units in one purchase unit (a carton of 24 bottles).
    perPurchase: quantity().notNull(),
    archivedAt: archivedAt(),
    archiveReason: text(),
    importJobId: uuid(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.importJobId),
    unique('stock_items_organization_id_id_unique').on(t.organizationId, t.id),
    uniqueIndex('stock_items_active_name_unique')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('stock_items_name', sql`char_length(${t.name}) between 2 and 80`),
    check('stock_items_per_purchase', sql`${t.perPurchase} > 0`),
  ],
)

// An item stocked in a store: its levels and average cost. On hand = the sum of its movements.
export const storeItems = pgTable(
  'store_items',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    storeId: uuid().notNull(),
    itemId: uuid().notNull(),
    parLevel: quantity().notNull().default('0'),
    reorderLevel: quantity().notNull().default('0'),
    // Changes only on receipts (brick 10); opening stock sets it.
    averageCost: unitCost().notNull().default('0'),
    // Taken out of the store (an import undone): kept for its history, not counted or listed;
    // adding the item again brings it back.
    removedAt: timestamp({ withTimezone: true }),
    importJobId: uuid(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    index().on(t.itemId),
    index().on(t.importJobId),
    unique('store_items_store_item_unique').on(t.storeId, t.itemId),
    unique('store_items_organization_id_id_unique').on(t.organizationId, t.id),
    ofHotel('store_items_property_fk', t),
    foreignKey({
      name: 'store_items_store_fk',
      columns: [t.propertyId, t.storeId],
      foreignColumns: [stores.propertyId, stores.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'store_items_item_fk',
      columns: [t.organizationId, t.itemId],
      foreignColumns: [stockItems.organizationId, stockItems.id],
    }).onDelete('restrict'),
    check(
      'store_items_levels',
      sql`${t.parLevel} >= 0 and ${t.reorderLevel} >= 0 and ${t.reorderLevel} <= ${t.parLevel}`,
    ),
    check('store_items_average_cost', sql`${t.averageCost} >= 0`),
  ],
)

export const stockCounts = pgTable(
  'stock_counts',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    storeId: uuid().notNull(),
    // The hotel's company when it was submitted, whose ledger the difference posts to.
    entityId: uuid().notNull(),
    status: stockCountStatusEnum().notNull(),
    // The hotel's business date at submit.
    businessDate: calendarDate().notNull(),
    // Sum of the line values (negative = short), and the hotel's limit at submit.
    total: amount().notNull(),
    limitValue: amount().notNull(),
    currency: currency(),
    submittedByMemberId: uuid().notNull(),
    submittedByName: text().notNull(),
    deviceId: uuid(),
    approvalId: uuid(),
    approverMemberId: uuid(),
    approverName: text(),
    postedAt: timestamptz(),
    postedBusinessDate: calendarDate(),
    journalId: uuid(),
    cancelledAt: timestamptz(),
    cancelledByName: text(),
    cancelReason: text(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.businessDate),
    index().on(t.storeId),
    index().on(t.approvalId),
    unique('stock_counts_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    unique('stock_counts_organization_id_id_unique').on(t.organizationId, t.id),
    // One count waits for approval per store: two can't be posted against the same stock.
    uniqueIndex('stock_counts_one_waiting')
      .on(t.storeId)
      .where(sql`${t.status} = 'pending_approval'`),
    ofHotel('stock_counts_property_fk', t),
    foreignKey({
      name: 'stock_counts_store_fk',
      columns: [t.propertyId, t.storeId],
      foreignColumns: [stores.propertyId, stores.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_counts_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_counts_journal_fk',
      columns: [t.journalId],
      foreignColumns: [ledgerJournals.id],
    }).onDelete('restrict'),
    check('stock_counts_naira', sql`${t.currency} = 'NGN'`),
    check(
      'stock_counts_posted',
      sql`(${t.status} = 'posted') = (${t.postedAt} is not null and ${t.postedBusinessDate} is not null)`,
    ),
    check(
      'stock_counts_cancelled',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancelReason} is not null)`,
    ),
  ],
)

// One line per item stocked in the store when it was counted; `counted` null = not counted. Expected
// and unit cost are kept for items left out too (migration 0079), so their value can be shown.
export const stockCountLines = pgTable(
  'stock_count_lines',
  {
    id: id(),
    organizationId: organizationId(),
    countId: uuid().notNull(),
    storeItemId: uuid().notNull(),
    lineNo: integer().notNull(),
    itemName: text().notNull(),
    issueUnit: text().notNull(),
    category: stockCategoryEnum().notNull(),
    counted: quantity(),
    expected: quantity(),
    difference: quantity(),
    unitCost: unitCost(),
    value: amount(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.countId),
    index().on(t.storeItemId),
    unique('stock_count_lines_item_unique').on(t.countId, t.storeItemId),
    foreignKey({
      name: 'stock_count_lines_count_fk',
      columns: [t.organizationId, t.countId],
      foreignColumns: [stockCounts.organizationId, stockCounts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_count_lines_store_item_fk',
      columns: [t.organizationId, t.storeItemId],
      foreignColumns: [storeItems.organizationId, storeItems.id],
    }).onDelete('restrict'),
    check(
      'stock_count_lines_counted',
      sql`(${t.counted} is null or ${t.expected} is not null)
        and (${t.counted} is null) = (${t.difference} is null)
        and (${t.counted} is null) = (${t.value} is null)
        and (${t.counted} is null or ${t.counted} >= 0)`,
    ),
  ],
)

// Append-only: quantity (signed, issue units), unit cost and value (quantity × cost, rounded once).
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    storeId: uuid().notNull(),
    itemId: uuid().notNull(),
    storeItemId: uuid().notNull(),
    kind: stockMovementKindEnum().notNull(),
    quantity: quantity().notNull(),
    unitCost: unitCost().notNull(),
    value: amount().notNull(),
    currency: currency(),
    businessDate: calendarDate().notNull(),
    countId: uuid(),
    // A receipt's goods received note (brick 10). Its key (organization_id, goods_receipt_id) is
    // hand-written in migration 0082, not here: purchase-orders.ts imports this file, and a cycle
    // would load its stock category enum before it exists.
    goodsReceiptId: uuid(),
    // An issue on a requisition, or a transfer sent, cancelled or received (brick 11). Their keys
    // (organization_id, …) are hand-written in migration 0083, for the same reason.
    stockIssueId: uuid(),
    transferId: uuid(),
    // A reversal (an import undone): the movement it reverses.
    reversesId: uuid().references((): AnyPgColumn => stockMovements.id, { onDelete: 'restrict' }),
    importJobId: uuid(),
    byMemberId: uuid(),
    byName: text().notNull(),
    deviceId: uuid(),
    idempotencyKey: uuid(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.businessDate),
    index().on(t.storeItemId),
    index().on(t.storeId),
    index().on(t.countId),
    index().on(t.goodsReceiptId),
    index().on(t.stockIssueId),
    index().on(t.transferId),
    index().on(t.importJobId),
    uniqueIndex('stock_movements_reversed_once')
      .on(t.reversesId)
      .where(sql`${t.reversesId} is not null`),
    unique('stock_movements_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    ofHotel('stock_movements_property_fk', t),
    foreignKey({
      name: 'stock_movements_store_item_fk',
      columns: [t.organizationId, t.storeItemId],
      foreignColumns: [storeItems.organizationId, storeItems.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_movements_count_fk',
      columns: [t.organizationId, t.countId],
      foreignColumns: [stockCounts.organizationId, stockCounts.id],
    }).onDelete('restrict'),
    check('stock_movements_naira', sql`${t.currency} = 'NGN'`),
    check('stock_movements_count', sql`(${t.kind} = 'count') = (${t.countId} is not null)`),
    check(
      'stock_movements_receipt',
      // As text: the value is added to the enum in the same migration (0082).
      sql`(${t.kind}::text = 'receipt') = (${t.goodsReceiptId} is not null)`,
    ),
    check(
      'stock_movements_issue',
      // As text: the values are added to the enum in the same migration (0083).
      sql`(${t.kind}::text = 'issue') = (${t.stockIssueId} is not null)`,
    ),
    check(
      'stock_movements_transfer',
      sql`(${t.kind}::text in ('transfer_out', 'transfer_in')) = (${t.transferId} is not null)`,
    ),
    check('stock_movements_cost', sql`${t.unitCost} >= 0`),
  ],
)

// A hotel's count approval limit (spec: "Count"): no row reads as ₦50,000.00.
export const stockSettings = pgTable(
  'stock_settings',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    countLimit: amount().notNull(),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('stock_settings_property_unique').on(t.propertyId),
    index().on(t.organizationId),
    ofHotel('stock_settings_property_fk', t),
    check('stock_settings_limit', sql`${t.countLimit} >= 0`),
  ],
)
