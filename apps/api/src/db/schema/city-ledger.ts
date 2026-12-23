// The city ledger (spec: docs/specs/stage-1-city-ledger.md, decision 0035): invoices and receipts
// per corporate account per company (legal entity). Balances are never stored: balance = issued
// invoices − active receipts, applied oldest first at read time. Invoices are numbered per company
// from `invoice_counters` (locked in the settlement's transaction, lock 2f), so numbers have no gaps
// and are never reused; an issued invoice is frozen (its snapshot and SHA-256), and the migration's
// trigger lets it only take its void columns once and its e-invoice columns once, never deleted. A
// receipt only takes its release once (undo or reverse), as brick 11's matches.
//
// Stage 5 brick 3 (spec: docs/specs/stage-5-allocation-credit-notes.md): allocations (a receipt's or
// an approved credit note's money on a named invoice) and WHT deducted are stored, append-only; a
// change stamps `released_at` on the old rows and writes new ones. Credit notes against stay
// invoices are numbered per company from the counter's own credit note sequence when approved, and
// frozen like invoices. Balance = issued invoices − active receipts − approved credit notes − WHT.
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
import { members, organizations } from './auth.ts'
import { corporateAccounts } from './corporate.ts'
import { bankAccounts } from './finance.ts'
import { folios, payments } from './folios.ts'
import { ledgerJournals } from './ledger.ts'
import { statementLines } from './matching.ts'
import { devices, entities, properties } from './tenancy.ts'

export const invoiceKindEnum = pgEnum('city_ledger_invoice_kind', ['stay', 'opening'])
export const invoiceStatusEnum = pgEnum('city_ledger_invoice_status', ['issued', 'void'])
export const receiptReleaseEnum = pgEnum('city_ledger_receipt_release', ['undo', 'reverse'])
export const creditNoteStatusEnum = pgEnum('credit_note_status', [
  'pending',
  'approved',
  'rejected',
  'withdrawn',
])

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
    // Credit notes have their own gapless sequence ({prefix}-CN-000001), taken when one is approved.
    creditNoteNextNumber: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    inEntity('invoice_counters_entity_fk', t),
    check(
      'invoice_counters_credit_note_number',
      sql`${t.creditNoteNextNumber} between 1 and 1000000`,
    ),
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
    // The hotel: a stay invoice's, or the hotel an opening balance is owed at (required since
    // 15 Dec 2026; null only on an opening balance brought in before then at a company with several
    // hotels, which counts only where every hotel of the company is in view). Set once.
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
    // An opening balance added after the company's ledger opening balances: its own journal
    // (Dr city ledger, Cr opening balance equity), since the trial balance didn't count it.
    journalId: uuid(),
    // A voided opening balance's journal taking it out of the ledger (its journal reversed, or the
    // correction of what the trial balance held); null when nothing was in the ledger.
    voidJournalId: uuid(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.accountId, t.entityId),
    index().on(t.organizationId, t.propertyId, t.issueDate),
    index().on(t.stayId),
    index().on(t.journalId).where(sql`${t.journalId} is not null`),
    index().on(t.voidJournalId).where(sql`${t.voidJournalId} is not null`),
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
    foreignKey({
      name: 'city_ledger_invoices_journal_fk',
      columns: [t.entityId, t.journalId],
      foreignColumns: [ledgerJournals.entityId, ledgerJournals.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'city_ledger_invoices_void_journal_fk',
      columns: [t.entityId, t.voidJournalId],
      foreignColumns: [ledgerJournals.entityId, ledgerJournals.id],
    }).onDelete('restrict'),
    check(
      'city_ledger_invoices_journal',
      sql`(${t.journalId} is null and ${t.voidJournalId} is null) or ${t.kind} = 'opening'`,
    ),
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

// A credit note against one issued stay invoice (spec: "Credit note"): drafted with a reason and an
// approver's request in one step (pending), then approved (numbered, frozen with its snapshot and
// SHA-256, never changed again), rejected or withdrawn (no number). `lines` are the invoice's net
// per charge code and each tax, reversed in proportion when drafted (never recomputed).
export const creditNotes = pgTable(
  'credit_notes',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    propertyId: uuid().notNull(),
    accountId: uuid().notNull(),
    invoiceId: uuid().notNull(),
    amount: amount().notNull(),
    currency: currency(),
    reason: text().notNull(),
    // CreditNoteLine[] (@vento/shared): what the ledger posts.
    lines: jsonb().notNull(),
    status: creditNoteStatusEnum().notNull().default('pending'),
    approvalId: uuid(),
    draftedByMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    draftedByName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    idempotencyKey: uuid().notNull(),
    // Set once, on approval, in the approver's transaction.
    number: integer(),
    numberText: text(),
    snapshot: jsonb(),
    contentHash: text(),
    approvedAt: timestamptz(),
    approvedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    approvedByName: text(),
    // The invoice's hotel's business date when approved: the day journal it posts in.
    businessDate: calendarDate(),
    // Set once when rejected or withdrawn.
    closedAt: timestamptz(),
    closedByName: text(),
    closeReason: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.accountId, t.entityId),
    index().on(t.invoiceId),
    index().on(t.organizationId, t.propertyId, t.businessDate),
    unique('credit_notes_organization_id_id_unique').on(t.organizationId, t.id),
    unique('credit_notes_key_unique').on(t.organizationId, t.idempotencyKey),
    uniqueIndex('credit_notes_number_unique')
      .on(t.entityId, t.number)
      .where(sql`${t.number} is not null`),
    inEntity('credit_notes_entity_fk', t),
    ofAccount('credit_notes_account_fk', t),
    foreignKey({
      name: 'credit_notes_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'credit_notes_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [cityLedgerInvoices.organizationId, cityLedgerInvoices.id],
    }).onDelete('restrict'),
    check('credit_notes_amount', sql`${t.amount} > 0`),
    check('credit_notes_currency', sql`${t.currency} = 'NGN'`),
    check('credit_notes_reason', sql`char_length(${t.reason}) between 3 and 200`),
    check(
      'credit_notes_approved',
      sql`(${t.status} = 'approved') = (${t.number} is not null and ${t.numberText} is not null and ${t.snapshot} is not null and ${t.contentHash} is not null and ${t.approvedAt} is not null and ${t.businessDate} is not null)`,
    ),
    check(
      'credit_notes_closed',
      sql`(${t.status} in ('rejected', 'withdrawn')) = (${t.closedAt} is not null)`,
    ),
  ],
)

// Money on a named invoice: from a receipt or an approved credit note. Released (a change, an Undo
// or Reverse of the receipt, or a void of the invoice) by stamping `released_at`, never deleted.
export const cityLedgerAllocations = pgTable(
  'city_ledger_allocations',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    accountId: uuid().notNull(),
    receiptId: uuid(),
    creditNoteId: uuid(),
    invoiceId: uuid().notNull(),
    amount: amount().notNull(),
    currency: currency(),
    // Where and on which business date it was made (statements as of a date read it).
    propertyId: uuid(),
    businessDate: calendarDate().notNull(),
    byMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    byName: text().notNull(),
    releasedAt: timestamptz(),
    releasedByName: text(),
    releaseBusinessDate: calendarDate(),
    releaseReason: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.accountId, t.entityId),
    index().on(t.receiptId),
    index().on(t.creditNoteId),
    index().on(t.invoiceId),
    inEntity('city_ledger_allocations_entity_fk', t),
    ofAccount('city_ledger_allocations_account_fk', t),
    foreignKey({
      name: 'city_ledger_allocations_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'city_ledger_allocations_receipt_fk',
      columns: [t.organizationId, t.receiptId],
      foreignColumns: [cityLedgerReceipts.organizationId, cityLedgerReceipts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'city_ledger_allocations_credit_note_fk',
      columns: [t.organizationId, t.creditNoteId],
      foreignColumns: [creditNotes.organizationId, creditNotes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'city_ledger_allocations_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [cityLedgerInvoices.organizationId, cityLedgerInvoices.id],
    }).onDelete('restrict'),
    check('city_ledger_allocations_amount', sql`${t.amount} > 0`),
    check('city_ledger_allocations_currency', sql`${t.currency} = 'NGN'`),
    check(
      'city_ledger_allocations_source',
      sql`(${t.receiptId} is null) <> (${t.creditNoteId} is null)`,
    ),
    check(
      'city_ledger_allocations_release',
      sql`(${t.releasedAt} is null) = (${t.releaseBusinessDate} is null)`,
    ),
  ],
)

// WHT a company deducted from an invoice, recorded with a receipt's allocation: the amount it
// typed and the certificate number, or Awaited (null) until Add certificate fills it once. Posts
// Dr WHT receivable, Cr city ledger control on the receipt's hotel's business date; a release posts
// it back on the release date.
export const cityLedgerWht = pgTable(
  'city_ledger_wht',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    accountId: uuid().notNull(),
    receiptId: uuid().notNull(),
    invoiceId: uuid().notNull(),
    amount: amount().notNull(),
    currency: currency(),
    certificateNumber: text(),
    certificateAddedAt: timestamptz(),
    certificateByName: text(),
    propertyId: uuid().notNull(),
    businessDate: calendarDate().notNull(),
    byMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    byName: text().notNull(),
    releasedAt: timestamptz(),
    releasedByName: text(),
    releaseBusinessDate: calendarDate(),
    releaseReason: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.accountId, t.entityId),
    index().on(t.receiptId),
    index().on(t.invoiceId),
    index().on(t.organizationId, t.propertyId, t.businessDate),
    unique('city_ledger_wht_organization_id_id_unique').on(t.organizationId, t.id),
    inEntity('city_ledger_wht_entity_fk', t),
    ofAccount('city_ledger_wht_account_fk', t),
    foreignKey({
      name: 'city_ledger_wht_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'city_ledger_wht_receipt_fk',
      columns: [t.organizationId, t.receiptId],
      foreignColumns: [cityLedgerReceipts.organizationId, cityLedgerReceipts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'city_ledger_wht_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [cityLedgerInvoices.organizationId, cityLedgerInvoices.id],
    }).onDelete('restrict'),
    check('city_ledger_wht_amount', sql`${t.amount} > 0`),
    check('city_ledger_wht_currency', sql`${t.currency} = 'NGN'`),
    check(
      'city_ledger_wht_certificate',
      sql`${t.certificateNumber} is null or char_length(${t.certificateNumber}) between 1 and 40`,
    ),
    check(
      'city_ledger_wht_release',
      sql`(${t.releasedAt} is null) = (${t.releaseBusinessDate} is null)`,
    ),
  ],
)

// --- Statements and reminders (Stage 5 brick 4, spec: docs/specs/stage-5-statements-reminders.md) --

export const cityLedgerMessageKindEnum = pgEnum('city_ledger_message_kind', [
  'statement',
  'before_due',
  'due',
  'past_7',
  'past_30',
])
export const cityLedgerMessageStatusEnum = pgEnum('city_ledger_message_status', [
  'queued',
  'sent',
  'delivered',
  'failed',
])

// One email to a corporate account's billing email: a statement (the 1st's or Send now) or an
// invoice reminder. Its id is Resend's idempotency key, so a retried job never sends twice; the
// unique keys make the daily job's queueing idempotent (one reminder per invoice and step, one
// automatic statement per account, company and month). Resend's webhook finds it by Resend's id and
// moves only its status. The address it went to is kept when the billing email changes.
export const cityLedgerMessages = pgTable(
  'city_ledger_messages',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    accountId: uuid().notNull(),
    kind: cityLedgerMessageKindEnum().notNull(),
    // Reminders only.
    invoiceId: uuid(),
    // Statements only.
    periodFrom: calendarDate(),
    periodTo: calendarDate(),
    recipient: text().notNull(),
    subject: text().notNull(),
    // Null: Automatic (the daily job).
    sentByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    sentByName: text(),
    status: cityLedgerMessageStatusEnum().notNull().default('queued'),
    providerMessageId: text(),
    reason: text(),
    attempts: integer().notNull().default(0),
    // Set just before the provider call and cleared on every outcome (decision 0049): a retry that
    // finds it set may have sent already.
    sendingAt: timestamptz(),
    sentAt: timestamptz(),
    deliveredAt: timestamptz(),
    failedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.organizationId, t.accountId, t.createdAt),
    index().on(t.invoiceId),
    uniqueIndex('city_ledger_messages_provider_unique')
      .on(t.providerMessageId)
      .where(sql`${t.providerMessageId} is not null`),
    uniqueIndex('city_ledger_messages_reminder_unique')
      .on(t.invoiceId, t.kind)
      .where(sql`${t.invoiceId} is not null`),
    uniqueIndex('city_ledger_messages_statement_unique')
      .on(t.accountId, t.entityId, t.periodFrom)
      .where(sql`${t.kind} = 'statement' and ${t.sentByMemberId} is null`),
    inEntity('city_ledger_messages_entity_fk', t),
    ofAccount('city_ledger_messages_account_fk', t),
    foreignKey({
      name: 'city_ledger_messages_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [cityLedgerInvoices.organizationId, cityLedgerInvoices.id],
    }).onDelete('restrict'),
    check(
      'city_ledger_messages_target',
      sql`(${t.kind} = 'statement') = (${t.invoiceId} is null and ${t.periodFrom} is not null and ${t.periodTo} is not null)`,
    ),
    check(
      'city_ledger_messages_sender',
      sql`(${t.sentByMemberId} is null) = (${t.sentByName} is null)`,
    ),
  ],
)
