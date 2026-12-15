// The ledger (spec: docs/specs/stage-5-chart-of-accounts.md, decisions 0004 and 0040): per company
// (entity), its accounts, the mapping from what its hotels record to them, journals with their lines,
// the gapless journal numbers per month and the months finance locks. A posted journal and its lines
// are append-only and balanced: the migration's triggers refuse any change once posted, any line
// change after a draft, and (at commit) a posted journal whose lines don't balance.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  char,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, archivedAt, calendarDate, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { entities, properties } from './tenancy.ts'

export const ledgerAccountTypeEnum = pgEnum('ledger_account_type', [
  'asset',
  'liability',
  'equity',
  'income',
  'expense',
])
export const ledgerDepartmentEnum = pgEnum('ledger_department', [
  'rooms',
  'food',
  'beverage',
  'events',
  'laundry',
  'spa',
  'other_operated',
  'admin',
  'sales_marketing',
  'maintenance',
  'utilities',
])
export const ledgerAccountRoleEnum = pgEnum('ledger_account_role', [
  'suspense',
  'guest_ledger',
  'city_ledger_control',
  'deposits_control',
  'retained_earnings',
])
export const ledgerMappingKindEnum = pgEnum('ledger_mapping_kind', [
  'charge_code',
  'tax',
  'payment_method',
  'bank_account',
  'pos_terminal',
  'city_ledger',
  'deposits',
  // Stage 5 brick 3: WHT a company deducted (Dr WHT receivable).
  'wht_receivable',
  // Stage 5 brick 6: supplier bills, their payments and petty cash.
  'accounts_payable',
  'input_vat',
  'wht_payable',
  'cash_over_short',
  'opening_equity',
  // Stage 5 brick 7: the fees inside card terminal and Paystack settlements.
  'card_fees',
  // Stage 5 brick 9: each stock category's stock and cost accounts.
  'stock',
  'stock_cost',
  // Stage 5 brick 10: goods received not invoiced.
  'grni',
  // Stage 5 brick 13: payroll costs and payables.
  'payroll_cost',
  'payroll_payable',
])
// Stage 5 brick 2: `night_audit`, one per company, hotel and closed business date.
export const journalSourceEnum = pgEnum('journal_source', [
  'manual',
  'opening',
  'reversal',
  'night_audit',
  // Stage 5 brick 6: one per approved bill, bill payment and petty cash movement.
  'bill',
  'bill_payment',
  'petty_cash',
  // Stage 5 brick 7: a bank charge from a statement line; a card or Paystack settlement.
  'bank_charge',
  'card_settlement',
  // Stage 5 brick 8: a tax remittance on a filed return.
  'tax_remittance',
  // Stage 5 brick 9: a stock count's difference.
  'stock_count',
  // An opening city ledger invoice added after the company's ledger opening balances.
  'opening_invoice',
  // Stage 5 brick 10: a goods received note.
  'goods_receipt',
  // Stage 5 brick 11: an issue on a requisition; a transfer between hotels or its shortfall.
  'stock_issue',
  'stock_transfer',
  // Stage 5 brick 13: an approved payroll run, and its payment from the bank.
  'payroll',
  'payroll_payment',
])
export const journalStatusEnum = pgEnum('journal_status', [
  'draft',
  'pending_approval',
  'posted',
  'discarded',
])
export const ledgerPeriodStatusEnum = pgEnum('ledger_period_status', ['open', 'locked'])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })
const ofEntity = (name: string, t: { organizationId: AnyPgColumn; entityId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.entityId],
    foreignColumns: [entities.organizationId, entities.id],
  }).onDelete('restrict')
const ofHotel = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')

// An account of one company. Archived, never deleted; a system role can't be archived or retyped.
export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    number: text().notNull(),
    name: text().notNull(),
    type: ledgerAccountTypeEnum().notNull(),
    department: ledgerDepartmentEnum(),
    role: ledgerAccountRoleEnum(),
    archivedAt: archivedAt(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId),
    ofEntity('ledger_accounts_entity_fk', t),
    unique('ledger_accounts_organization_id_id_unique').on(t.organizationId, t.id),
    // Target of the lines' and mappings' keys: an account of the same company.
    unique('ledger_accounts_entity_id_id_unique').on(t.entityId, t.id),
    // Numbers are unique in the company, archived accounts included.
    unique('ledger_accounts_number_unique').on(t.entityId, t.number),
    uniqueIndex('ledger_accounts_active_name_unique')
      .on(t.entityId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    uniqueIndex('ledger_accounts_role_unique')
      .on(t.entityId, t.role)
      .where(sql`${t.role} is not null`),
    check('ledger_accounts_number', sql`${t.number} ~ '^[0-9]{4}$'`),
    check('ledger_accounts_name', sql`char_length(${t.name}) between 2 and 80`),
    check('ledger_accounts_role_active', sql`${t.role} is null or ${t.archivedAt} is null`),
  ],
)

// Where an item posts: a charge code, a tax, a payment method at a hotel, a bank account, a POS
// terminal, the city ledger or guest deposits. A row exists once mapped; none means Suspense.
export const ledgerMappings = pgTable(
  'ledger_mappings',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    kind: ledgerMappingKindEnum().notNull(),
    // The charge code, tax id, "{hotelId}:{method}", bank account or terminal id; '' for controls.
    key: text().notNull(),
    // The hotel of a payment method or terminal.
    propertyId: uuid(),
    accountId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId),
    index().on(t.accountId),
    index().on(t.propertyId),
    ofEntity('ledger_mappings_entity_fk', t),
    ofHotel('ledger_mappings_property_fk', t),
    foreignKey({
      name: 'ledger_mappings_account_fk',
      columns: [t.entityId, t.accountId],
      foreignColumns: [ledgerAccounts.entityId, ledgerAccounts.id],
    }).onDelete('restrict'),
    unique('ledger_mappings_item_unique').on(t.entityId, t.kind, t.key),
  ],
)

// A journal: a document date, a source and two or more lines. Numbered when it posts.
export const ledgerJournals = pgTable(
  'ledger_journals',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    // JE-KHL-26-11-0001, given when it posts; null before.
    number: text(),
    // The company document date (plan ⚑ 3): in an open month, not after its hotels' latest date.
    date: calendarDate().notNull(),
    source: journalSourceEnum().notNull(),
    status: journalStatusEnum().notNull().default('draft'),
    memo: text().notNull(),
    totalDebit: amount().notNull().default('0'),
    totalCredit: amount().notNull().default('0'),
    currency: currency(),
    // A reversal: what it reverses, and why.
    reversesId: uuid().references((): AnyPgColumn => ledgerJournals.id, { onDelete: 'restrict' }),
    reason: text(),
    // The approval it waits for or was posted by (approvals table; no key, as decision 0018).
    approvalId: uuid(),
    importJobId: uuid(),
    // A night audit journal (Stage 5 brick 2): the hotel and the business date it closes (= date).
    propertyId: uuid(),
    businessDate: calendarDate(),
    draftedByMemberId: uuid(),
    draftedByName: text().notNull(),
    approvedByMemberId: uuid(),
    approvedByName: text(),
    postedAt: timestamptz(),
    // The last answer that sent it back to draft.
    rejectedByName: text(),
    rejectComment: text(),
    rejectedAt: timestamptz(),
    idempotencyKey: uuid().notNull(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId, t.date),
    index().on(t.entityId, t.status),
    index().on(t.reversesId),
    index().on(t.approvalId),
    index().on(t.importJobId),
    index().on(t.propertyId),
    ofEntity('ledger_journals_entity_fk', t),
    ofHotel('ledger_journals_property_fk', t),
    // One night audit journal per company, hotel and business date: a retry or a second job finds
    // it and does nothing. Only night audit journals carry a hotel (the check below).
    uniqueIndex('ledger_journals_night_audit_unique')
      .on(t.entityId, t.propertyId, t.businessDate)
      .where(sql`${t.propertyId} is not null`),
    unique('ledger_journals_entity_id_id_unique').on(t.entityId, t.id),
    unique('ledger_journals_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    uniqueIndex('ledger_journals_number_unique')
      .on(t.entityId, t.number)
      .where(sql`${t.number} is not null`),
    // A journal is reversed once.
    uniqueIndex('ledger_journals_reversed_once')
      .on(t.reversesId)
      .where(sql`${t.reversesId} is not null and ${t.status} <> 'discarded'`),
    check('ledger_journals_memo', sql`char_length(${t.memo}) between 1 and 200`),
    check('ledger_journals_naira', sql`${t.currency} = 'NGN'`),
    check(
      'ledger_journals_posted',
      sql`(${t.status} = 'posted') = (${t.number} is not null and ${t.postedAt} is not null)`,
    ),
    check(
      'ledger_journals_balanced',
      sql`${t.status} <> 'posted' or (${t.totalDebit} = ${t.totalCredit} and ${t.totalDebit} > 0)`,
    ),
    check(
      'ledger_journals_night_audit',
      sql`(${t.source}::text = 'night_audit') = (${t.propertyId} is not null and ${t.businessDate} is not null)
        and (${t.businessDate} is null or ${t.businessDate} = ${t.date})`,
    ),
    check(
      'ledger_journals_reversal',
      sql`(${t.source} = 'reversal') = (${t.reversesId} is not null)
        and (${t.reversesId} is null or ${t.reason} is not null)`,
    ),
  ],
)

export const ledgerJournalLines = pgTable(
  'ledger_journal_lines',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    journalId: uuid().notNull(),
    lineNo: integer().notNull(),
    accountId: uuid().notNull(),
    propertyId: uuid(),
    department: ledgerDepartmentEnum(),
    debit: amount().notNull().default('0'),
    credit: amount().notNull().default('0'),
    currency: currency(),
    memo: text(),
    // A night audit line in Suspense (Stage 5 brick 2): the item that had no account, so the
    // Ledger page can count what is left to map. Null on every other line.
    unmappedKind: ledgerMappingKindEnum(),
    unmappedKey: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId),
    index().on(t.journalId),
    index().on(t.accountId),
    index().on(t.propertyId),
    ofEntity('ledger_journal_lines_entity_fk', t),
    ofHotel('ledger_journal_lines_property_fk', t),
    foreignKey({
      name: 'ledger_journal_lines_journal_fk',
      columns: [t.entityId, t.journalId],
      foreignColumns: [ledgerJournals.entityId, ledgerJournals.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'ledger_journal_lines_account_fk',
      columns: [t.entityId, t.accountId],
      foreignColumns: [ledgerAccounts.entityId, ledgerAccounts.id],
    }).onDelete('restrict'),
    unique('ledger_journal_lines_line_unique').on(t.journalId, t.lineNo),
    check(
      'ledger_journal_lines_one_side',
      sql`(${t.debit} > 0 and ${t.credit} = 0) or (${t.credit} > 0 and ${t.debit} = 0)`,
    ),
    check('ledger_journal_lines_naira', sql`${t.currency} = 'NGN'`),
    check('ledger_journal_lines_memo', sql`${t.memo} is null or char_length(${t.memo}) <= 200`),
    check(
      'ledger_journal_lines_unmapped',
      sql`(${t.unmappedKind} is null) = (${t.unmappedKey} is null)`,
    ),
  ],
)

// The next journal number per company per month, taken FOR UPDATE when a journal posts, so numbers
// have no gaps and are never reused (a rolled-back posting gives its number back).
export const ledgerJournalCounters = pgTable(
  'ledger_journal_counters',
  {
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    month: char({ length: 7 }).notNull(),
    nextNumber: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.entityId, t.month] }),
    index().on(t.organizationId),
    ofEntity('ledger_journal_counters_entity_fk', t),
    check('ledger_journal_counters_month', sql`${t.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
  ],
)

// A month of a company, once someone locks it. No row means open.
export const ledgerPeriods = pgTable(
  'ledger_periods',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    month: char({ length: 7 }).notNull(),
    status: ledgerPeriodStatusEnum().notNull(),
    lockedAt: timestamptz(),
    lockedByMemberId: uuid(),
    lockedByName: text(),
    reopenedAt: timestamptz(),
    reopenedByMemberId: uuid(),
    reopenedByName: text(),
    reopenReason: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId),
    ofEntity('ledger_periods_entity_fk', t),
    unique('ledger_periods_month_unique').on(t.entityId, t.month),
    check('ledger_periods_month', sql`${t.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
    check(
      'ledger_periods_locked',
      sql`${t.status} <> 'locked' or (${t.lockedAt} is not null and ${t.lockedByName} is not null)`,
    ),
    check(
      'ledger_periods_reopened',
      sql`${t.reopenedAt} is null or (${t.reopenedByName} is not null and ${t.reopenReason} is not null)`,
    ),
  ],
)
