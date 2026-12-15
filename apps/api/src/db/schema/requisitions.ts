// Requisitions and transfers (spec: docs/specs/stage-5-requisitions.md). A requisition belongs to a
// hotel and one of its stores, for one department; its lines are items stocked in that store,
// rewritten while it is a draft. An issue is one append-only record (with its lines) of what the
// storekeeper handed over on a requisition, at the average cost of the moment. A transfer belongs to
// the sending hotel and store and names the receiving store (the same hotel, or a hotel of the same
// company); its lines keep what was sent at the sending store's average cost and, once received,
// what arrived. Numbers are per hotel from `procurement_counters`.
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
import { stockCategoryEnum, stockItems, storeItems, stores } from './stores.ts'
import { entities, properties } from './tenancy.ts'

export const requisitionStatusEnum = pgEnum('requisition_status', [
  'draft',
  'submitted',
  'approved',
  'issued',
  'cancelled',
])
export const requisitionDepartmentEnum = pgEnum('requisition_department', [
  'kitchen',
  'bar',
  'housekeeping',
  'maintenance',
])
export const stockTransferStatusEnum = pgEnum('stock_transfer_status', [
  'sent',
  'received',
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
const journal = (name: string, column: AnyPgColumn) =>
  foreignKey({ name, columns: [column], foreignColumns: [ledgerJournals.id] }).onDelete('restrict')

export const requisitions = pgTable(
  'requisitions',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    storeId: uuid().notNull(),
    // Given on submit.
    number: text(),
    status: requisitionStatusEnum().notNull().default('draft'),
    department: requisitionDepartmentEnum().notNull(),
    // The calendar date it was raised (the hotel's time zone): a document date, not the business
    // date (issues carry that).
    requestDate: calendarDate().notNull(),
    note: text(),
    // Member ids carry no keys and names are snapshots (decision 0018), as on purchase orders.
    raisedByMemberId: uuid().notNull(),
    raisedByName: text().notNull(),
    approvedByMemberId: uuid(),
    approvedByName: text(),
    approvedAt: timestamptz(),
    declinedByName: text(),
    declineComment: text(),
    cancelledAt: timestamptz(),
    cancelledByName: text(),
    cancelReason: text(),
    // Issued with "Nothing more to come": what was still to issue never will be.
    nothingMore: boolean().notNull().default(false),
    version: integer().notNull().default(1),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.status),
    index().on(t.storeId),
    unique('requisitions_organization_id_id_unique').on(t.organizationId, t.id),
    unique('requisitions_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    uniqueIndex('requisitions_number_unique')
      .on(t.propertyId, t.number)
      .where(sql`${t.number} is not null`),
    ofHotel('requisitions_property_fk', t),
    foreignKey({
      name: 'requisitions_store_fk',
      columns: [t.propertyId, t.storeId],
      foreignColumns: [stores.propertyId, stores.id],
    }).onDelete('restrict'),
    check(
      'requisitions_numbered',
      sql`${t.status} in ('draft', 'cancelled') or ${t.number} is not null`,
    ),
    check(
      'requisitions_approved',
      sql`${t.status} not in ('approved', 'issued') or ${t.approvedByMemberId} is not null`,
    ),
    check(
      'requisitions_cancelled',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancelReason} is not null)`,
    ),
  ],
)

// What is asked: an item of the requisition's store, in its issue unit. Name and unit as asked.
export const requisitionLines = pgTable(
  'requisition_lines',
  {
    id: id(),
    organizationId: organizationId(),
    requisitionId: uuid().notNull(),
    lineNo: integer().notNull(),
    storeItemId: uuid().notNull(),
    itemName: text().notNull(),
    category: stockCategoryEnum().notNull(),
    issueUnit: text().notNull(),
    quantity: quantity().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.requisitionId),
    index().on(t.storeItemId),
    unique('requisition_lines_item_unique').on(t.requisitionId, t.storeItemId),
    unique('requisition_lines_organization_id_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'requisition_lines_requisition_fk',
      columns: [t.organizationId, t.requisitionId],
      foreignColumns: [requisitions.organizationId, requisitions.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'requisition_lines_store_item_fk',
      columns: [t.organizationId, t.storeItemId],
      foreignColumns: [storeItems.organizationId, storeItems.id],
    }).onDelete('restrict'),
    check('requisition_lines_quantity', sql`${t.quantity} > 0`),
  ],
)

// One issue on a requisition, with the issuer's PIN, dated the hotel's business date. Never changed.
export const stockIssues = pgTable(
  'stock_issues',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    // The hotel's company when issued, whose ledger the issue posts to.
    entityId: uuid().notNull(),
    storeId: uuid().notNull(),
    requisitionId: uuid().notNull(),
    department: requisitionDepartmentEnum().notNull(),
    businessDate: calendarDate().notNull(),
    // Σ line values (each quantity × average cost, rounded once).
    value: amount().notNull(),
    currency: currency(),
    nothingMore: boolean().notNull().default(false),
    issuedByMemberId: uuid().notNull(),
    issuedByName: text().notNull(),
    deviceId: uuid(),
    journalId: uuid(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.businessDate),
    index().on(t.requisitionId),
    index().on(t.storeId),
    unique('stock_issues_organization_id_id_unique').on(t.organizationId, t.id),
    unique('stock_issues_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    ofHotel('stock_issues_property_fk', t),
    foreignKey({
      name: 'stock_issues_requisition_fk',
      columns: [t.organizationId, t.requisitionId],
      foreignColumns: [requisitions.organizationId, requisitions.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_issues_store_fk',
      columns: [t.propertyId, t.storeId],
      foreignColumns: [stores.propertyId, stores.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_issues_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    journal('stock_issues_journal_fk', t.journalId),
    check('stock_issues_naira', sql`${t.currency} = 'NGN'`),
    check('stock_issues_value', sql`${t.value} >= 0`),
  ],
)

export const stockIssueLines = pgTable(
  'stock_issue_lines',
  {
    id: id(),
    organizationId: organizationId(),
    issueId: uuid().notNull(),
    requisitionLineId: uuid().notNull(),
    storeItemId: uuid().notNull(),
    lineNo: integer().notNull(),
    itemName: text().notNull(),
    category: stockCategoryEnum().notNull(),
    issueUnit: text().notNull(),
    quantity: quantity().notNull(),
    unitCost: unitCost().notNull(),
    value: amount().notNull(),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.issueId),
    index().on(t.requisitionLineId),
    unique('stock_issue_lines_organization_id_id_unique').on(t.organizationId, t.id),
    unique('stock_issue_lines_line_unique').on(t.issueId, t.requisitionLineId),
    foreignKey({
      name: 'stock_issue_lines_issue_fk',
      columns: [t.organizationId, t.issueId],
      foreignColumns: [stockIssues.organizationId, stockIssues.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_issue_lines_requisition_line_fk',
      columns: [t.organizationId, t.requisitionLineId],
      foreignColumns: [requisitionLines.organizationId, requisitionLines.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_issue_lines_store_item_fk',
      columns: [t.organizationId, t.storeItemId],
      foreignColumns: [storeItems.organizationId, storeItems.id],
    }).onDelete('restrict'),
    check('stock_issue_lines_quantity', sql`${t.quantity} > 0`),
    check('stock_issue_lines_value', sql`${t.unitCost} >= 0 and ${t.value} >= 0`),
    check('stock_issue_lines_naira', sql`${t.currency} = 'NGN'`),
  ],
)

// A transfer: sent from one store (its hotel is `propertyId`) to another store of the same company.
export const stockTransfers = pgTable(
  'stock_transfers',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    storeId: uuid().notNull(),
    toPropertyId: uuid().notNull(),
    toStoreId: uuid().notNull(),
    // The sending hotel's company when sent (the receiving hotel's is the same).
    entityId: uuid().notNull(),
    number: text().notNull(),
    status: stockTransferStatusEnum().notNull().default('sent'),
    // The calendar date sent (the document date) and the sending hotel's business date.
    sentDate: calendarDate().notNull(),
    sentBusinessDate: calendarDate().notNull(),
    note: text(),
    // Σ line values at the sending store's average cost; short = sent value − received value.
    sentValue: amount().notNull(),
    receivedValue: amount(),
    shortValue: amount(),
    currency: currency(),
    sentByMemberId: uuid().notNull(),
    sentByName: text().notNull(),
    sentDeviceId: uuid(),
    sendJournalId: uuid(),
    receivedAt: timestamptz(),
    receivedByMemberId: uuid(),
    receivedByName: text(),
    receivedDeviceId: uuid(),
    receivedBusinessDate: calendarDate(),
    receiveReason: text(),
    receiveJournalId: uuid(),
    receiveIdempotencyKey: uuid(),
    cancelledAt: timestamptz(),
    cancelledByName: text(),
    cancelReason: text(),
    cancelJournalId: uuid(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.status),
    index().on(t.organizationId, t.toPropertyId, t.status),
    index().on(t.storeId),
    index().on(t.toStoreId),
    unique('stock_transfers_organization_id_id_unique').on(t.organizationId, t.id),
    unique('stock_transfers_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    unique('stock_transfers_receive_idempotency_unique').on(
      t.organizationId,
      t.receiveIdempotencyKey,
    ),
    unique('stock_transfers_number_unique').on(t.propertyId, t.number),
    ofHotel('stock_transfers_property_fk', t),
    foreignKey({
      name: 'stock_transfers_to_property_fk',
      columns: [t.organizationId, t.toPropertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_transfers_store_fk',
      columns: [t.propertyId, t.storeId],
      foreignColumns: [stores.propertyId, stores.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_transfers_to_store_fk',
      columns: [t.toPropertyId, t.toStoreId],
      foreignColumns: [stores.propertyId, stores.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_transfers_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    journal('stock_transfers_send_journal_fk', t.sendJournalId),
    journal('stock_transfers_receive_journal_fk', t.receiveJournalId),
    journal('stock_transfers_cancel_journal_fk', t.cancelJournalId),
    check('stock_transfers_naira', sql`${t.currency} = 'NGN'`),
    check('stock_transfers_two_stores', sql`${t.storeId} <> ${t.toStoreId}`),
    check(
      'stock_transfers_received',
      sql`(${t.status} = 'received') = (${t.receivedAt} is not null and ${t.receivedValue} is not null and ${t.shortValue} is not null and ${t.receivedBusinessDate} is not null)`,
    ),
    check(
      'stock_transfers_cancelled',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancelReason} is not null)`,
    ),
  ],
)

// One line per item sent: quantity and value at the sending store's average cost, then what was
// received (once) into the receiving store's item, at the same cost.
export const stockTransferLines = pgTable(
  'stock_transfer_lines',
  {
    id: id(),
    organizationId: organizationId(),
    transferId: uuid().notNull(),
    lineNo: integer().notNull(),
    storeItemId: uuid().notNull(),
    itemId: uuid().notNull(),
    itemName: text().notNull(),
    category: stockCategoryEnum().notNull(),
    issueUnit: text().notNull(),
    quantity: quantity().notNull(),
    unitCost: unitCost().notNull(),
    value: amount().notNull(),
    received: quantity(),
    receivedValue: amount(),
    toStoreItemId: uuid(),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.transferId),
    index().on(t.storeItemId),
    index().on(t.toStoreItemId),
    unique('stock_transfer_lines_item_unique').on(t.transferId, t.storeItemId),
    unique('stock_transfer_lines_organization_id_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'stock_transfer_lines_transfer_fk',
      columns: [t.organizationId, t.transferId],
      foreignColumns: [stockTransfers.organizationId, stockTransfers.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_transfer_lines_store_item_fk',
      columns: [t.organizationId, t.storeItemId],
      foreignColumns: [storeItems.organizationId, storeItems.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_transfer_lines_to_store_item_fk',
      columns: [t.organizationId, t.toStoreItemId],
      foreignColumns: [storeItems.organizationId, storeItems.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stock_transfer_lines_item_fk',
      columns: [t.organizationId, t.itemId],
      foreignColumns: [stockItems.organizationId, stockItems.id],
    }).onDelete('restrict'),
    check('stock_transfer_lines_quantity', sql`${t.quantity} > 0`),
    check('stock_transfer_lines_value', sql`${t.unitCost} >= 0 and ${t.value} >= 0`),
    check(
      'stock_transfer_lines_received',
      sql`(${t.received} is null) = (${t.receivedValue} is null)
        and (${t.received} is null or (${t.received} >= 0 and ${t.received} <= ${t.quantity}))`,
    ),
    check('stock_transfer_lines_naira', sql`${t.currency} = 'NGN'`),
  ],
)
