// The city ledger (spec: docs/specs/stage-1-city-ledger.md, decision 0035): invoices and receipts
// per corporate account per company (legal entity). Balances are never stored: balance = issued
// invoices − active receipts, applied oldest first at read time. Invoices are numbered per company
// from `invoice_counters` (locked in the settlement's transaction, lock 2f), so numbers have no gaps
// and are never reused; an issued invoice is frozen (its snapshot and SHA-256), and the migration's
// trigger lets it only take its void columns once and its e-invoice columns once, never deleted. A
// receipt only takes its release once (undo or reverse), as brick 11's matches.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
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
import { corporateAccounts } from './corporate.ts'
import { bankAccounts } from './finance.ts'
import { folios, payments } from './folios.ts'
import { statementLines } from './matching.ts'
import { devices, entities, properties } from './tenancy.ts'

export const invoiceKindEnum = pgEnum('city_ledger_invoice_kind', ['stay', 'opening'])
export const invoiceStatusEnum = pgEnum('city_ledger_invoice_status', ['issued', 'void'])
export const receiptReleaseEnum = pgEnum('city_ledger_receipt_release', ['undo', 'reverse'])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })
const inEntity = (name: string, t: { organizationId: AnyPgColumn; entityId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.entityId],
    foreignColumns: [entities.organizationId, entities.id],
  }).onDelete('restrict')
const ofAccount = (name: string, t: { organizationId: AnyPgColumn; accountId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.accountId],
    foreignColumns: [corporateAccounts.organizationId, corporateAccounts.id],
  }).onDelete('restrict')

// One row per company: its prefix and the next number. Locked FOR UPDATE by a settlement (2f).
// `firstNumber` and `prefix` can change only until `firstIssuedAt` is set.
export const invoiceCounters = pgTable(
  'invoice_counters',
  {
    entityId: uuid().primaryKey(),
    organizationId: organizationId(),
    prefix: text().notNull(),
    firstNumber: integer().notNull().default(1),
    nextNumber: integer().notNull().default(1),
    firstIssuedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    inEntity('invoice_counters_entity_fk', t),
    unique('invoice_counters_prefix_unique').on(t.organizationId, t.prefix),
    check('invoice_counters_prefix', sql`${t.prefix} ~ '^[A-Z]{2,5}$'`),
    check(
      'invoice_counters_numbers',
      sql`${t.firstNumber} between 1 and 999999 and ${t.nextNumber} >= ${t.firstNumber}`,
    ),
  ],
)

export const cityLedgerInvoices = pgTable(
  'city_ledger_invoices',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    // Null for an opening balance (it belongs to the company only).
    propertyId: uuid(),
    accountId: uuid().notNull(),
    kind: invoiceKindEnum().notNull(),
    number: integer(),
    // "KHL-000119"; an opening balance's old number.
    numberText: text().notNull(),
    legacyNumber: text(),
    issueDate: calendarDate().notNull(),
    dueDate: calendarDate().notNull(),
    termsDays: integer().notNull(),
    amount: amount().notNull(),
    currency: currency(),
    folioId: uuid(),
    paymentId: uuid(),
    stayId: uuid(),
    reservationId: uuid(),
    lpoNumber: text(),
    // InvoiceData (@vento/shared printing), frozen; null for opening balances.
    snapshot: jsonb(),
    contentHash: text(),
    status: invoiceStatusEnum().notNull().default('issued'),
    voidedAt: timestamptz(),
    voidedByMemberId: uuid(),
    voidedByName: text(),
    voidReason: text(),
    voidBusinessDate: calendarDate(),
    // E-invoicing (decision 0035): set once by a provider after commit; null = not submitted.
    einvoiceStatus: text(),
    einvoiceReference: text(),
    einvoiceQr: text(),
    einvoiceSubmittedAt: timestamptz(),
    byMemberId: uuid().notNull(),
    byName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    // The issuing hotel's business date (an opening balance: the date it was added).
    businessDate: calendarDate().notNull(),
    // Brick 17's import job, so its undo can find what it added.
    importJobId: uuid(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.accountId, t.entityId),
    index().on(t.organizationId, t.propertyId, t.issueDate),
    index().on(t.stayId),
    unique('city_ledger_invoices_organization_id_id_unique').on(t.organizationId, t.id),
    inEntity('city_ledger_invoices_entity_fk', t),
    ofAccount('city_ledger_invoices_account_fk', t),
    foreignKey({
      name: 'city_ledger_invoices_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    // The folio, its payment and the invoice stay in one hotel.
    foreignKey({
      name: 'city_ledger_invoices_folio_fk',
      columns: [t.propertyId, t.folioId],
      foreignColumns: [folios.propertyId, folios.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'city_ledger_invoices_payment_fk',
      columns: [t.propertyId, t.paymentId],
      foreignColumns: [payments.propertyId, payments.id],
    }).onDelete('restrict'),
    uniqueIndex('city_ledger_invoices_number_unique')
      .on(t.entityId, t.number)
      .where(sql`${t.kind} = 'stay'`),
    uniqueIndex('city_ledger_invoices_active_folio')
      .on(t.folioId)
      .where(sql`${t.status} = 'issued'`),
    check(
      'city_ledger_invoices_kind',
      sql`(${t.kind} = 'stay') = (${t.number} is not null and ${t.folioId} is not null and ${t.propertyId} is not null and ${t.paymentId} is not null and ${t.snapshot} is not null and ${t.contentHash} is not null)`,
    ),
    check('city_ledger_invoices_amount', sql`${t.amount} > 0`),
    check('city_ledger_invoices_currency', sql`${t.currency} = 'NGN'`),
    check(
      'city_ledger_invoices_void',
      sql`(${t.status} = 'void') = (${t.voidedAt} is not null and ${t.voidBusinessDate} is not null)`,
    ),
    check(
      'city_ledger_invoices_lpo',
      sql`${t.lpoNumber} is null or char_length(${t.lpoNumber}) <= 30`,
    ),
  ],
)

export const cityLedgerReceipts = pgTable(
  'city_ledger_receipts',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    accountId: uuid().notNull(),
    statementLineId: uuid().notNull(),
    bankAccountId: uuid().notNull(),
    amount: amount().notNull(),
    currency: currency(),
    // The bank line's date: when the money arrived.
    receivedOn: calendarDate().notNull(),
    // The hotel it was received at, and that hotel's business date.
    propertyId: uuid().notNull(),
    businessDate: calendarDate().notNull(),
    byMemberId: uuid().notNull(),
    byName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    idempotencyKey: uuid().notNull(),
    // Released once: an Undo within 8 seconds or a reversal with a reason.
    releaseKind: receiptReleaseEnum(),
    reversedAt: timestamptz(),
    reversedByMemberId: uuid(),
    reversedByName: text(),
    reverseReason: text(),
    reverseBusinessDate: calendarDate(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.accountId, t.entityId),
    index().on(t.organizationId, t.propertyId, t.businessDate),
    unique('city_ledger_receipts_organization_id_id_unique').on(t.organizationId, t.id),
    unique('city_ledger_receipts_key_unique').on(t.organizationId, t.idempotencyKey),
    inEntity('city_ledger_receipts_entity_fk', t),
    ofAccount('city_ledger_receipts_account_fk', t),
    foreignKey({
      name: 'city_ledger_receipts_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'city_ledger_receipts_line_fk',
      columns: [t.organizationId, t.statementLineId],
      foreignColumns: [statementLines.organizationId, statementLines.id],
    }).onDelete('restrict'),
    // The receipt's company is its bank account's company.
    foreignKey({
      name: 'city_ledger_receipts_bank_account_fk',
      columns: [t.entityId, t.bankAccountId],
      foreignColumns: [bankAccounts.entityId, bankAccounts.id],
    }).onDelete('restrict'),
    uniqueIndex('city_ledger_receipts_active_line')
      .on(t.statementLineId)
      .where(sql`${t.reversedAt} is null`),
    check('city_ledger_receipts_amount', sql`${t.amount} > 0`),
    check('city_ledger_receipts_currency', sql`${t.currency} = 'NGN'`),
    check(
      'city_ledger_receipts_release',
      sql`(${t.releaseKind} is null) = (${t.reversedAt} is null) and (${t.releaseKind} is distinct from 'reverse' or ${t.reverseReason} is not null)`,
    ),
  ],
)
