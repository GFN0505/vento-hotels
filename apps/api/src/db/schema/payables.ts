// Suppliers, bills and petty cash (spec: docs/specs/stage-5-suppliers-bills.md). Suppliers are
// group-level master data (no hotel), archived never deleted. A bill belongs to a company and one of
// its hotels; its payments and the petty cash entries are append-only (the migration's triggers),
// a correction is a reversing row linked to the original. WHT rates are dated configuration:
// Vento's templates (seeded by migration, To verify) copied into each group's rules on first use.
import { type SQLWrapper, sql } from 'drizzle-orm'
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
import { amount, archivedAt, calendarDate, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { bankAccounts } from './finance.ts'
import { ledgerAccounts, ledgerDepartmentEnum, ledgerJournals } from './ledger.ts'
import { entities, properties } from './tenancy.ts'

export const whtCategoryEnum = pgEnum('wht_category', [
  'supply_of_goods',
  'construction',
  'contracts',
  'professional_services',
  'commission',
  'rent',
  'other_services',
  'none',
])
export const payeeTypeEnum = pgEnum('payee_type', ['company', 'individual'])
// Who a rule's deductions are paid to (Stage 5 brick 8, data To verify): NRS, or the state IRS of the
// paying hotel's state.
export const whtAuthorityEnum = pgEnum('wht_authority', ['nrs', 'state_irs'])
export const billStatusEnum = pgEnum('bill_status', [
  'draft',
  'pending_approval',
  'approved',
  'part_paid',
  'paid',
  'void',
])
export const paymentSourceEnum = pgEnum('bill_payment_source', ['bank', 'petty_cash'])
export const pettyCashEntryKindEnum = pgEnum('petty_cash_entry_kind', [
  'top_up',
  'expense',
  'bill_payment',
  'bill_payment_reversed',
  'count',
])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })
// A WHT or VAT rate: numeric(7,4).
const rate = () => numeric({ precision: 7, scale: 4, mode: 'string' })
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
const ofAccount = (name: string, t: { entityId: AnyPgColumn; accountId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.entityId, t.accountId],
    foreignColumns: [ledgerAccounts.entityId, ledgerAccounts.id],
  }).onDelete('restrict')
const ofJournal = (name: string, t: { entityId: AnyPgColumn; journalId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.entityId, t.journalId],
    foreignColumns: [ledgerJournals.entityId, ledgerJournals.id],
  }).onDelete('restrict')

// Vento's starting WHT rules: no organization, seeded by migration; every value To verify.
export const whtRuleTemplates = pgTable(
  'wht_rule_templates',
  {
    id: id(),
    category: whtCategoryEnum().notNull(),
    payeeType: payeeTypeEnum().notNull(),
    ratePercent: rate().notNull(),
    // The higher rate for a payee without a TIN.
    rateWithoutTin: rate().notNull(),
    effectiveFrom: calendarDate().notNull(),
    effectiveTo: calendarDate(),
    source: text().notNull(),
    authority: whtAuthorityEnum().notNull().default('nrs'),
    ...timestamps,
  },
  (t) => [
    unique('wht_rule_templates_unique').on(t.category, t.payeeType, t.effectiveFrom),
    check(
      'wht_rule_templates_rates',
      sql`${t.ratePercent} between 0 and 100
      and ${t.rateWithoutTin} between 0 and 100`,
    ),
  ],
)

// A group's WHT rules, copied from the templates the first time a payment needs one. Each row is
// in force from its date to the next (or its end); a payment stores the rate it used, never
// recomputed. Unverified until finance records who checked it against the law and the source.
export const whtRules = pgTable(
  'wht_rules',
  {
    id: id(),
    organizationId: organizationId(),
    category: whtCategoryEnum().notNull(),
    payeeType: payeeTypeEnum().notNull(),
    ratePercent: rate().notNull(),
    rateWithoutTin: rate().notNull(),
    effectiveFrom: calendarDate().notNull(),
    effectiveTo: calendarDate(),
    source: text().notNull(),
    authority: whtAuthorityEnum().notNull().default('nrs'),
    verifiedOn: calendarDate(),
    verifiedByName: text(),
    verifiedSource: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.category, t.payeeType),
    unique('wht_rules_organization_id_id_unique').on(t.organizationId, t.id),
    unique('wht_rules_unique').on(t.organizationId, t.category, t.payeeType, t.effectiveFrom),
    check(
      'wht_rules_rates',
      sql`${t.ratePercent} between 0 and 100
      and ${t.rateWithoutTin} between 0 and 100`,
    ),
    check(
      'wht_rules_range',
      sql`${t.effectiveTo} is null or ${t.effectiveTo} > ${t.effectiveFrom}`,
    ),
    check(
      'wht_rules_verified',
      sql`(${t.verifiedOn} is null) = (${t.verifiedByName} is null)
        and (${t.verifiedOn} is null) = (${t.verifiedSource} is null)`,
    ),
  ],
)

export const suppliers = pgTable(
  'suppliers',
  {
    id: id(),
    organizationId: organizationId(),
    name: text().notNull(),
    tin: text(),
    rcNumber: text(),
    contactName: text(),
    phone: text(),
    email: text(),
    address: text(),
    bankName: text(),
    accountNumber: text(),
    accountName: text(),
    whtCategory: whtCategoryEnum().notNull(),
    payeeType: payeeTypeEnum().notNull().default('company'),
    archivedAt: archivedAt(),
    archiveReason: text(),
    importJobId: uuid(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.importJobId),
    unique('suppliers_organization_id_id_unique').on(t.organizationId, t.id),
    uniqueIndex('suppliers_active_name_unique')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('suppliers_name', sql`char_length(${t.name}) between 2 and 120`),
    check(
      'suppliers_account_number',
      sql`${t.accountNumber} is null or ${t.accountNumber} ~ '^[0-9]{10}$'`,
    ),
    // Bank, account number and account name come together.
    check(
      'suppliers_bank_complete',
      sql`(${t.bankName} is null) = (${t.accountNumber} is null)
        and (${t.accountNumber} is null) = (${t.accountName} is null)`,
    ),
  ],
)

// D43: an invoice number as the unique index compares it (lower case, whitespace removed). The
// same expression in the index and in queries, so a lookup uses the index and agrees with it; the
// explicit whitespace class matches invoiceNumberKey in @vento/shared.
export const invoiceNumberKeySql = (value: SQLWrapper | string) =>
  sql`lower(regexp_replace(${value}, '[ \\t\\n\\r\\f\\v]', '', 'g'))`

export const bills = pgTable(
  'bills',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    propertyId: uuid().notNull(),
    supplierId: uuid().notNull(),
    supplierInvoiceNumber: text().notNull(),
    billDate: calendarDate().notNull(),
    dueDate: calendarDate().notNull(),
    status: billStatusEnum().notNull().default('draft'),
    subtotal: amount().notNull(),
    inputVat: amount().notNull().default('0'),
    total: amount().notNull(),
    currency: currency(),
    enteredByMemberId: uuid(),
    enteredByName: text().notNull(),
    // The request it waits for (approvals table; no key, as decision 0018).
    approvalId: uuid(),
    approvedByMemberId: uuid(),
    approvedByName: text(),
    approvedAt: timestamptz(),
    journalId: uuid(),
    // The last decline, which sent it back to draft.
    declinedByName: text(),
    declineComment: text(),
    voidedAt: timestamptz(),
    voidedByName: text(),
    voidReason: text(),
    voidJournalId: uuid(),
    // Brought in by the suppliers import as an opening balance (approved, never paid in Vento before);
    // no journal when the company's opening trial balance holds it.
    opening: boolean().notNull().default(false),
    importJobId: uuid(),
    // Stage 5 brick 10: the goods received note it bills. Its key (organization_id, goods_receipt_id)
    // is hand-written in migration 0082, not here: purchase-orders.ts already imports this file.
    goodsReceiptId: uuid(),
    idempotencyKey: uuid().notNull(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.status),
    // One bill per goods received note, among bills that aren't void.
    uniqueIndex('bills_one_per_receipt')
      .on(t.goodsReceiptId)
      .where(sql`${t.goodsReceiptId} is not null and ${t.status} <> 'void'`),
    index().on(t.organizationId, t.entityId),
    index().on(t.supplierId),
    index().on(t.approvalId),
    index().on(t.journalId),
    index().on(t.voidJournalId),
    index().on(t.importJobId),
    index().on(t.organizationId, t.propertyId, t.dueDate),
    ofEntity('bills_entity_fk', t),
    ofHotel('bills_property_fk', t),
    foreignKey({
      name: 'bills_supplier_fk',
      columns: [t.organizationId, t.supplierId],
      foreignColumns: [suppliers.organizationId, suppliers.id],
    }).onDelete('restrict'),
    ofJournal('bills_journal_fk', t),
    foreignKey({
      name: 'bills_void_journal_fk',
      columns: [t.entityId, t.voidJournalId],
      foreignColumns: [ledgerJournals.entityId, ledgerJournals.id],
    }).onDelete('restrict'),
    unique('bills_entity_id_id_unique').on(t.entityId, t.id),
    unique('bills_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    // The supplier's invoice number once among its bills that aren't void, whatever the capitals
    // and spaces (D43; invoiceNumberKey in @vento/shared is the same rule, with the same explicit
    // whitespace class, so the app's check and the index never disagree).
    uniqueIndex('bills_invoice_number_unique')
      .on(t.supplierId, invoiceNumberKeySql(t.supplierInvoiceNumber))
      .where(sql`${t.status} <> 'void'`),
    check('bills_currency', sql`${t.currency} = 'NGN'`),
    check('bills_due', sql`${t.dueDate} >= ${t.billDate}`),
    check(
      'bills_amounts',
      sql`${t.subtotal} > 0 and ${t.inputVat} >= 0 and ${t.total} = ${t.subtotal} + ${t.inputVat}`,
    ),
    check('bills_invoice_number', sql`char_length(${t.supplierInvoiceNumber}) between 1 and 40`),
    // An opening bill brought in before the company's trial balance has no journal of its own: the
    // trial balance's accounts payable holds it (ledger/opening.ts).
    check(
      'bills_posted',
      sql`${t.status} not in ('approved', 'part_paid', 'paid') or ${t.journalId} is not null or ${t.opening}`,
    ),
    check('bills_void', sql`(${t.status} = 'void') = (${t.voidedAt} is not null)`),
  ],
)

// A bill's lines: an expense or asset account of its company, a department, what it was for.
// Rewritten while the bill is a draft; fixed from approval (the migration's trigger).
export const billLines = pgTable(
  'bill_lines',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    billId: uuid().notNull(),
    lineNo: integer().notNull(),
    accountId: uuid().notNull(),
    department: ledgerDepartmentEnum(),
    description: text().notNull(),
    amount: amount().notNull(),
    currency: currency(),
    // Stage 5 brick 10: the goods received note line it bills, on a bill against a receipt. Its key
    // (organization_id, goods_receipt_line_id) is hand-written in migration 0082, as bills'.
    goodsReceiptLineId: uuid(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId),
    index().on(t.billId),
    index().on(t.accountId),
    foreignKey({
      name: 'bill_lines_bill_fk',
      columns: [t.entityId, t.billId],
      foreignColumns: [bills.entityId, bills.id],
    }).onDelete('cascade'),
    ofAccount('bill_lines_account_fk', t),
    unique('bill_lines_line_unique').on(t.billId, t.lineNo),
    check('bill_lines_amount', sql`${t.amount} > 0`),
    check('bill_lines_currency', sql`${t.currency} = 'NGN'`),
  ],
)

// One petty cash float per hotel: its company, the cash account it posts to and the float.
export const pettyCashFloats = pgTable(
  'petty_cash_floats',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    propertyId: uuid().notNull(),
    accountId: uuid().notNull(),
    floatAmount: amount().notNull(),
    currency: currency(),
    setUpByName: text().notNull(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId),
    index().on(t.accountId),
    ofEntity('petty_cash_floats_entity_fk', t),
    ofHotel('petty_cash_floats_property_fk', t),
    ofAccount('petty_cash_floats_account_fk', t),
    unique('petty_cash_floats_property_unique').on(t.propertyId),
    unique('petty_cash_floats_entity_id_id_unique').on(t.entityId, t.id),
    check('petty_cash_floats_amount', sql`${t.floatAmount} > 0`),
    check('petty_cash_floats_currency', sql`${t.currency} = 'NGN'`),
  ],
)

// A payment recorded on a bill (made at the bank or from petty cash; Vento moves no money). A
// reversal is a second row pointing at the first, with its own journal. Append-only.
export const billPayments = pgTable(
  'bill_payments',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    propertyId: uuid().notNull(),
    billId: uuid().notNull(),
    // The payment date, or the reversal's date.
    paidOn: calendarDate().notNull(),
    source: paymentSourceEnum().notNull(),
    bankAccountId: uuid(),
    pettyCashId: uuid(),
    reference: text().notNull(),
    gross: amount().notNull(),
    wht: amount().notNull().default('0'),
    net: amount().notNull(),
    currency: currency(),
    // The rule used, as it was then (null for No WHT).
    whtRuleId: uuid(),
    whtRate: rate(),
    whtCategory: whtCategoryEnum(),
    whtToVerify: boolean().notNull().default(false),
    whtOverrideReason: text(),
    journalId: uuid().notNull(),
    reversesId: uuid().references((): AnyPgColumn => billPayments.id, { onDelete: 'restrict' }),
    reason: text(),
    byMemberId: uuid(),
    byName: text().notNull(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    index().on(t.billId),
    index().on(t.bankAccountId),
    index().on(t.pettyCashId),
    index().on(t.journalId),
    index().on(t.whtRuleId),
    ofEntity('bill_payments_entity_fk', t),
    ofHotel('bill_payments_property_fk', t),
    foreignKey({
      name: 'bill_payments_bill_fk',
      columns: [t.entityId, t.billId],
      foreignColumns: [bills.entityId, bills.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bill_payments_bank_fk',
      columns: [t.entityId, t.bankAccountId],
      foreignColumns: [bankAccounts.entityId, bankAccounts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bill_payments_petty_cash_fk',
      columns: [t.entityId, t.pettyCashId],
      foreignColumns: [pettyCashFloats.entityId, pettyCashFloats.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bill_payments_wht_rule_fk',
      columns: [t.organizationId, t.whtRuleId],
      foreignColumns: [whtRules.organizationId, whtRules.id],
    }).onDelete('restrict'),
    ofJournal('bill_payments_journal_fk', t),
    unique('bill_payments_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    // A payment is reversed once.
    uniqueIndex('bill_payments_reversed_once')
      .on(t.reversesId)
      .where(sql`${t.reversesId} is not null`),
    check('bill_payments_currency', sql`${t.currency} = 'NGN'`),
    check(
      'bill_payments_amounts',
      sql`${t.gross} > 0 and ${t.wht} >= 0 and ${t.wht} <= ${t.gross} and ${t.net} = ${t.gross} - ${t.wht}`,
    ),
    check(
      'bill_payments_source',
      sql`(${t.source} = 'bank') = (${t.bankAccountId} is not null)
        and (${t.source} = 'petty_cash') = (${t.pettyCashId} is not null)`,
    ),
    check('bill_payments_reversal', sql`(${t.reversesId} is null) = (${t.reason} is null)`),
  ],
)

// Every movement of a hotel's petty cash, signed (money in positive): top-ups, expenses, bills paid
// from it (and their reversals) and count differences. Balance = the sum. Append-only.
export const pettyCashEntries = pgTable(
  'petty_cash_entries',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    propertyId: uuid().notNull(),
    pettyCashId: uuid().notNull(),
    kind: pettyCashEntryKindEnum().notNull(),
    // The expense, top-up or payment date; a count's business date.
    date: calendarDate().notNull(),
    amount: amount().notNull(),
    currency: currency(),
    // An expense: its account, department, VAT, note, supplier and receipt photo (private bucket).
    accountId: uuid(),
    department: ledgerDepartmentEnum(),
    inputVat: amount(),
    description: text(),
    supplierId: uuid(),
    receiptKey: text(),
    receiptContentType: text(),
    // A top-up's bank account and reference.
    bankAccountId: uuid(),
    reference: text(),
    // A count: what should have been there and what was.
    expected: amount(),
    counted: amount(),
    billPaymentId: uuid(),
    journalId: uuid(),
    byMemberId: uuid(),
    byName: text().notNull(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.date),
    index().on(t.pettyCashId),
    index().on(t.accountId),
    index().on(t.supplierId),
    index().on(t.bankAccountId),
    index().on(t.billPaymentId),
    index().on(t.journalId),
    ofEntity('petty_cash_entries_entity_fk', t),
    ofHotel('petty_cash_entries_property_fk', t),
    foreignKey({
      name: 'petty_cash_entries_float_fk',
      columns: [t.entityId, t.pettyCashId],
      foreignColumns: [pettyCashFloats.entityId, pettyCashFloats.id],
    }).onDelete('restrict'),
    ofAccount('petty_cash_entries_account_fk', t),
    foreignKey({
      name: 'petty_cash_entries_supplier_fk',
      columns: [t.organizationId, t.supplierId],
      foreignColumns: [suppliers.organizationId, suppliers.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'petty_cash_entries_bank_fk',
      columns: [t.entityId, t.bankAccountId],
      foreignColumns: [bankAccounts.entityId, bankAccounts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'petty_cash_entries_payment_fk',
      columns: [t.billPaymentId],
      foreignColumns: [billPayments.id],
    }).onDelete('restrict'),
    ofJournal('petty_cash_entries_journal_fk', t),
    unique('petty_cash_entries_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    check('petty_cash_entries_currency', sql`${t.currency} = 'NGN'`),
    // Only a count can be ₦0.00 (a count with no difference); every other movement moves money,
    // in its own direction, and posts a journal.
    check(
      'petty_cash_entries_sign',
      sql`case ${t.kind}
        when 'top_up' then ${t.amount} > 0
        when 'bill_payment_reversed' then ${t.amount} > 0
        when 'expense' then ${t.amount} < 0
        when 'bill_payment' then ${t.amount} < 0
        else true end`,
    ),
    check(
      'petty_cash_entries_journal',
      sql`(${t.journalId} is null) = (${t.kind} = 'count' and ${t.amount} = 0)`,
    ),
    check(
      'petty_cash_entries_count',
      sql`(${t.kind} = 'count') = (${t.counted} is not null and ${t.expected} is not null)`,
    ),
    check(
      'petty_cash_entries_expense',
      sql`(${t.kind} = 'expense') = (${t.accountId} is not null)`,
    ),
    check(
      'petty_cash_entries_payment',
      sql`(${t.kind} in ('bill_payment', 'bill_payment_reversed')) = (${t.billPaymentId} is not null)`,
    ),
  ],
)
