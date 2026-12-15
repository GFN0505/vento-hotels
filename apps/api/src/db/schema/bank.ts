// Bank reconciliation (spec: docs/specs/stage-5-bank-reconciliation.md). A debit statement line is
// tied to one record (a bank bill payment or a petty cash top-up from the same account) or posted
// as a bank charge (its own journal); each statement month keeps its closing balances as they came
// (import or typed, the latest date wins); a signed month stores its figures and items as they
// were. Links take their release once (vento_set_once), balances and sign offs are append-only.
import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, calendarDate, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { bankAccounts } from './finance.ts'
import { ledgerAccounts, ledgerJournals } from './ledger.ts'
import { importJobs, statementLines } from './matching.ts'
import { billPayments, pettyCashEntries } from './payables.ts'
import { payrollRuns } from './payroll.ts'
import { taxRemittances } from './tax-returns.ts'
import { properties } from './tenancy.ts'

export const bankLinkKindEnum = pgEnum('bank_link_kind', [
  'bill_payment',
  'top_up',
  'bank_charge',
  // Stage 5 brick 8.
  'tax_remittance',
  // Stage 5 brick 13: a payroll run's payment (its net on the bank schedule).
  'payroll_payment',
])
export const bankLinkHowEnum = pgEnum('bank_link_how', ['accepted', 'manual'])
export const bankBalanceSourceEnum = pgEnum('bank_balance_source', ['import', 'typed'])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

// What a debit line is: a bill payment, a top-up or a bank charge. One active link per line, per
// bill payment and per top-up.
export const bankLineLinks = pgTable(
  'bank_line_links',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    bankAccountId: uuid().notNull(),
    statementLineId: uuid().notNull(),
    kind: bankLinkKindEnum().notNull(),
    billPaymentId: uuid(),
    pettyCashEntryId: uuid(),
    // A tax remittance (Stage 5 brick 8).
    taxRemittanceId: uuid(),
    // A paid payroll run (Stage 5 brick 13).
    payrollRunId: uuid(),
    // A bank charge: the expense account, the hotel it's booked to and its journal.
    accountId: uuid(),
    propertyId: uuid(),
    journalId: uuid(),
    how: bankLinkHowEnum(),
    outOfWindowReason: text(),
    byMemberId: uuid().notNull(),
    byName: text().notNull(),
    releasedAt: timestamptz(),
    releasedByMemberId: uuid(),
    releasedByName: text(),
    releaseReason: text(),
    // A bank charge's reversing journal.
    releaseJournalId: uuid(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.bankAccountId),
    index().on(t.statementLineId),
    index().on(t.billPaymentId),
    index().on(t.pettyCashEntryId),
    index().on(t.taxRemittanceId),
    index().on(t.payrollRunId),
    index().on(t.journalId),
    index().on(t.accountId),
    index().on(t.propertyId),
    foreignKey({
      name: 'bank_line_links_bank_fk',
      columns: [t.entityId, t.bankAccountId],
      foreignColumns: [bankAccounts.entityId, bankAccounts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_line_links_line_fk',
      columns: [t.organizationId, t.statementLineId],
      foreignColumns: [statementLines.organizationId, statementLines.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_line_links_payment_fk',
      columns: [t.billPaymentId],
      foreignColumns: [billPayments.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_line_links_top_up_fk',
      columns: [t.pettyCashEntryId],
      foreignColumns: [pettyCashEntries.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_line_links_tax_remittance_fk',
      columns: [t.taxRemittanceId],
      foreignColumns: [taxRemittances.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_line_links_payroll_run_fk',
      columns: [t.entityId, t.payrollRunId],
      foreignColumns: [payrollRuns.entityId, payrollRuns.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_line_links_account_fk',
      columns: [t.entityId, t.accountId],
      foreignColumns: [ledgerAccounts.entityId, ledgerAccounts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_line_links_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_line_links_journal_fk',
      columns: [t.entityId, t.journalId],
      foreignColumns: [ledgerJournals.entityId, ledgerJournals.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_line_links_release_journal_fk',
      columns: [t.entityId, t.releaseJournalId],
      foreignColumns: [ledgerJournals.entityId, ledgerJournals.id],
    }).onDelete('restrict'),
    uniqueIndex('bank_line_links_active_line')
      .on(t.statementLineId)
      .where(sql`${t.releasedAt} is null`),
    uniqueIndex('bank_line_links_active_payment')
      .on(t.billPaymentId)
      .where(sql`${t.releasedAt} is null and ${t.billPaymentId} is not null`),
    uniqueIndex('bank_line_links_active_top_up')
      .on(t.pettyCashEntryId)
      .where(sql`${t.releasedAt} is null and ${t.pettyCashEntryId} is not null`),
    uniqueIndex('bank_line_links_active_tax_remittance')
      .on(t.taxRemittanceId)
      .where(sql`${t.releasedAt} is null and ${t.taxRemittanceId} is not null`),
    uniqueIndex('bank_line_links_active_payroll_run')
      .on(t.payrollRunId)
      .where(sql`${t.releasedAt} is null and ${t.payrollRunId} is not null`),
    // Compared as text: the migration that adds 'tax_remittance' to the enum can't use the new
    // value in the same transaction.
    check(
      'bank_line_links_kind',
      sql`case ${t.kind}::text
        when 'bill_payment' then ${t.billPaymentId} is not null and ${t.pettyCashEntryId} is null and ${t.taxRemittanceId} is null and ${t.payrollRunId} is null and ${t.journalId} is null and ${t.how} is not null
        when 'top_up' then ${t.pettyCashEntryId} is not null and ${t.billPaymentId} is null and ${t.taxRemittanceId} is null and ${t.payrollRunId} is null and ${t.journalId} is null and ${t.how} is not null
        when 'tax_remittance' then ${t.taxRemittanceId} is not null and ${t.billPaymentId} is null and ${t.pettyCashEntryId} is null and ${t.payrollRunId} is null and ${t.journalId} is null and ${t.how} is not null
        when 'payroll_payment' then ${t.payrollRunId} is not null and ${t.billPaymentId} is null and ${t.pettyCashEntryId} is null and ${t.taxRemittanceId} is null and ${t.journalId} is null and ${t.how} is not null
        else ${t.journalId} is not null and ${t.accountId} is not null and ${t.propertyId} is not null
          and ${t.billPaymentId} is null and ${t.pettyCashEntryId} is null and ${t.taxRemittanceId} is null and ${t.payrollRunId} is null and ${t.how} is null end`,
    ),
    check(
      'bank_line_links_release',
      sql`${t.releasedAt} is null or (${t.releasedByName} is not null and ${t.releaseReason} is not null)`,
    ),
  ],
)

// A statement's closing balance for a month: from an import (the balance after its last line of
// that month) or typed. The current one is the latest date (ties: the latest written), ignoring
// imports since undone. May be negative (an overdraft).
export const bankStatementBalances = pgTable(
  'bank_statement_balances',
  {
    id: id(),
    organizationId: organizationId(),
    bankAccountId: uuid().notNull(),
    month: text().notNull(),
    balanceDate: calendarDate().notNull(),
    balance: amount().notNull(),
    source: bankBalanceSourceEnum().notNull(),
    importJobId: uuid(),
    byMemberId: uuid().notNull(),
    byName: text().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.bankAccountId, t.month),
    index().on(t.importJobId),
    foreignKey({
      name: 'bank_statement_balances_bank_fk',
      columns: [t.organizationId, t.bankAccountId],
      foreignColumns: [bankAccounts.organizationId, bankAccounts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_statement_balances_job_fk',
      columns: [t.organizationId, t.importJobId],
      foreignColumns: [importJobs.organizationId, importJobs.id],
    }).onDelete('restrict'),
    check('bank_statement_balances_month', sql`${t.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
    check('bank_statement_balances_date', sql`to_char(${t.balanceDate}, 'YYYY-MM') = ${t.month}`),
    check(
      'bank_statement_balances_source',
      sql`(${t.source} = 'import') = (${t.importJobId} is not null)`,
    ),
  ],
)

// A signed month of one bank account: the figures and items as they were. Once per account and
// month; nothing reopens it (out of scope).
export const bankReconciliations = pgTable(
  'bank_reconciliations',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    bankAccountId: uuid().notNull(),
    month: text().notNull(),
    ledgerAccountId: uuid().notNull(),
    closingBalance: amount().notNull(),
    ledgerBalance: amount().notNull(),
    figures: jsonb().notNull(),
    signedByMemberId: uuid().notNull(),
    signedByName: text().notNull(),
    signedAt: timestamptz().notNull().defaultNow(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId),
    index().on(t.ledgerAccountId),
    foreignKey({
      name: 'bank_reconciliations_bank_fk',
      columns: [t.entityId, t.bankAccountId],
      foreignColumns: [bankAccounts.entityId, bankAccounts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'bank_reconciliations_ledger_account_fk',
      columns: [t.entityId, t.ledgerAccountId],
      foreignColumns: [ledgerAccounts.entityId, ledgerAccounts.id],
    }).onDelete('restrict'),
    unique('bank_reconciliations_month_unique').on(t.bankAccountId, t.month),
    unique('bank_reconciliations_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    check('bank_reconciliations_month', sql`${t.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
  ],
)
