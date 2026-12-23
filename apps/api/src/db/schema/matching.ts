// Statement imports and payment matching (spec: docs/specs/stage-1-payment-matching.md). Imports
// follow the data-import skill's job lifecycle (`import_jobs`, `import_rows`; brick 17 adds kinds).
// Statement lines, matches, match lines and set asides are evidence beside the payments, not
// postings (decision 0004): the migration's vento_set_once() trigger lets a line change only its
// status, and a match, match line or set aside only take their release once. Partial unique indexes
// keep a payment and a line in one active match at most. A matched state is never stored on
// `payments`: it is read from `payment_matches`.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, calendarDate, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { bankAccounts, posTerminals } from './finance.ts'
import { payments } from './folios.ts'
import { properties } from './tenancy.ts'

export const importKindEnum = pgEnum('import_kind', [
  'bank_statement',
  'terminal_report',
  // Brick 17: data import (docs/specs/stage-1-data-import.md).
  'rooms',
  'guests',
  'companies',
  'reservations',
  'opening_balances',
  // Stage 5 brick 1: a company's ledger opening balances (docs/specs/stage-5-chart-of-accounts.md).
  'ledger_opening_balances',
  // Stage 5 brick 6: suppliers, with open bills as opening balances.
  'suppliers',
  // Stage 5 brick 9: items in a hotel's stores with their opening stock.
  'stock_items',
  // Stage 5 brick 12: a company's employees with their pay and tax so far this year.
  'employees',
  // Stage 6 brick 1b: a hotel's daily figures from the old system, before go-live.
  'past_figures',
])
export const importStatusEnum = pgEnum('import_status', [
  'uploaded',
  'validated',
  'previewed',
  'applied',
  'undone',
  'failed',
])
export const importRowStatusEnum = pgEnum('import_row_status', [
  'valid',
  'invalid',
  'skipped',
  'duplicate',
  'applied',
  'undone',
  // Brick 17: a reservation the inventory no longer had room for when it was imported.
  'conflict',
])
export const statementLineKindEnum = pgEnum('statement_line_kind', ['bank', 'terminal'])
// Stage 5 brick 7: money out of the bank is imported too (debits). Terminal lines are always `in`.
export const statementLineDirectionEnum = pgEnum('statement_line_direction', ['in', 'out'])
export const statementLineStatusEnum = pgEnum('statement_line_status', [
  'unmatched',
  'matched',
  'set_aside',
  'undone',
])
export const matchKindEnum = pgEnum('payment_match_kind', ['transfer', 'pos'])
export const matchHowEnum = pgEnum('payment_match_how', ['auto', 'accepted', 'manual'])
export const matchRuleEnum = pgEnum('payment_match_rule', ['reference', 'rrn', 'name'])
export const setAsideCategoryEnum = pgEnum('set_aside_category', [
  'other_income',
  'not_hotel',
  'terminal_settlement',
  // Brick 11b: Paystack's payout of a connection's payments, set aside automatically.
  'paystack_settlement',
])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const inProperty = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

export const importJobs = pgTable(
  'import_jobs',
  {
    id: id(),
    organizationId: organizationId(),
    // The hotel it was imported at (the account may serve others too).
    propertyId: uuid().notNull(),
    kind: importKindEnum().notNull(),
    bankAccountId: uuid(),
    provider: text(),
    status: importStatusEnum().notNull().default('uploaded'),
    fileName: text().notNull(),
    // In the private bucket under imports/{organizationId}/{jobId}; null once purged.
    fileKey: text(),
    fileHash: text().notNull(),
    // The file's header row (no data).
    headers: jsonb().$type<string[]>().notNull(),
    mapping: jsonb(),
    mappingRemembered: boolean().notNull().default(false),
    headersChanged: boolean().notNull().default(false),
    rowCount: integer().notNull().default(0),
    validCount: integer().notNull().default(0),
    errorCount: integer().notNull().default(0),
    // Counted at validation: debits, declined, already imported.
    counts: jsonb().$type<Record<string, number>>(),
    // Row numbers skipped with problems when applied.
    skippedRows: jsonb().$type<number[]>(),
    progress: integer().notNull().default(0),
    result: jsonb(),
    appliedAt: timestamptz(),
    undoneAt: timestamptz(),
    undoReason: text(),
    undoneByName: text(),
    filePurgedAt: timestamptz(),
    createdByMemberId: uuid().notNull(),
    createdByName: text().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.kind, t.fileHash),
    index().on(t.organizationId, t.propertyId, t.createdAt),
    inProperty('import_jobs_property_fk', t),
    unique('import_jobs_organization_id_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'import_jobs_bank_account_fk',
      columns: [t.organizationId, t.bankAccountId],
      foreignColumns: [bankAccounts.organizationId, bankAccounts.id],
    }).onDelete('restrict'),
    check(
      'import_jobs_source',
      sql`(${t.kind} = 'bank_statement') = (${t.bankAccountId} is not null) and (${t.kind} = 'terminal_report') = (${t.provider} is not null)`,
    ),
  ],
)

export const importRows = pgTable(
  'import_rows',
  {
    id: id(),
    organizationId: organizationId(),
    jobId: uuid().notNull(),
    rowNumber: integer().notNull(),
    // The mapped fields only, as text (cleared when the file is purged).
    raw: jsonb().$type<Record<string, string> | null>(),
    // The line as it will be stored.
    normalized: jsonb(),
    status: importRowStatusEnum().notNull(),
    errors: jsonb().$type<{ field: string | null; message: string }[]>(),
    // Brick 17: what applying the row created ({ kind, id }), for its undo.
    created: jsonb().$type<{ kind: string; id: string }[]>(),
    ...timestamps,
  },
  (t) => [
    unique('import_rows_job_row_unique').on(t.jobId, t.rowNumber),
    index().on(t.organizationId),
    foreignKey({
      name: 'import_rows_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [importJobs.organizationId, importJobs.id],
    }).onDelete('restrict'),
  ],
)

// The columns matched once per bank account or terminal provider, and remembered.
export const statementMappings = pgTable(
  'statement_mappings',
  {
    id: id(),
    organizationId: organizationId(),
    kind: importKindEnum().notNull(),
    // The zero uuid for a terminal report; the provider is '' for a bank statement.
    bankAccountKey: uuid().notNull(),
    provider: text().notNull(),
    headers: jsonb().$type<string[]>().notNull(),
    fields: jsonb().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('statement_mappings_source_unique').on(
      t.organizationId,
      t.kind,
      t.bankAccountKey,
      t.provider,
    ),
  ],
)

export const statementLines = pgTable(
  'statement_lines',
  {
    id: id(),
    organizationId: organizationId(),
    kind: statementLineKindEnum().notNull(),
    // Bank lines: the account. Terminal lines: the terminal, its hotel and the account it settles into.
    bankAccountId: uuid(),
    posTerminalId: uuid(),
    propertyId: uuid(),
    importJobId: uuid().notNull(),
    rowNumber: integer().notNull(),
    // Stage 5 brick 7: a credit (`in`) or a debit (`out`); the amount is positive either way.
    direction: statementLineDirectionEnum().notNull().default('in'),
    lineDate: calendarDate().notNull(),
    lineTime: time(),
    valueDate: calendarDate(),
    currency: char({ length: 3 }).notNull(),
    // Bank: the credit. Terminal: the gross card payment.
    amount: amount().notNull(),
    fee: amount(),
    settledAmount: amount(),
    narration: text().notNull(),
    reference: text(),
    rrn: text(),
    balanceAfter: amount(),
    fingerprint: text().notNull(),
    status: statementLineStatusEnum().notNull().default('unmatched'),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.bankAccountId, t.status),
    index().on(t.organizationId, t.posTerminalId, t.lineDate),
    index().on(t.organizationId, t.propertyId, t.status),
    index().on(t.importJobId),
    index().on(t.organizationId, t.bankAccountId, t.lineDate),
    unique('statement_lines_organization_id_id_unique').on(t.organizationId, t.id),
    uniqueIndex('statement_lines_fingerprint_unique')
      .on(t.organizationId, t.fingerprint)
      .where(sql`${t.status} <> 'undone'`),
    uniqueIndex('statement_lines_rrn_unique')
      .on(t.posTerminalId, t.rrn)
      .where(sql`${t.kind} = 'terminal' and ${t.status} <> 'undone'`),
    foreignKey({
      name: 'statement_lines_job_fk',
      columns: [t.organizationId, t.importJobId],
      foreignColumns: [importJobs.organizationId, importJobs.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'statement_lines_bank_account_fk',
      columns: [t.organizationId, t.bankAccountId],
      foreignColumns: [bankAccounts.organizationId, bankAccounts.id],
    }).onDelete('restrict'),
    // A terminal line's hotel is its terminal's.
    foreignKey({
      name: 'statement_lines_terminal_fk',
      columns: [t.propertyId, t.posTerminalId],
      foreignColumns: [posTerminals.propertyId, posTerminals.id],
    }).onDelete('restrict'),
    check(
      'statement_lines_kind',
      sql`(${t.kind} = 'bank' and ${t.bankAccountId} is not null and ${t.posTerminalId} is null)
        or (${t.kind} = 'terminal' and ${t.posTerminalId} is not null and ${t.propertyId} is not null and ${t.rrn} is not null)`,
    ),
    check('statement_lines_amount', sql`${t.amount} > 0`),
    check('statement_lines_direction', sql`${t.kind} = 'bank' or ${t.direction} = 'in'`),
    check('statement_lines_currency', sql`${t.currency} in ('NGN','USD','GBP','EUR')`),
  ],
)

export const paymentMatches = pgTable(
  'payment_matches',
  {
    id: id(),
    organizationId: organizationId(),
    // The payment's hotel.
    propertyId: uuid().notNull(),
    paymentId: uuid().notNull(),
    kind: matchKindEnum().notNull(),
    how: matchHowEnum().notNull(),
    rule: matchRuleEnum(),
    importJobId: uuid(),
    byMemberId: uuid().notNull(),
    byName: text().notNull(),
    businessDate: calendarDate().notNull(),
    outOfWindowReason: text(),
    unmatchedAt: timestamptz(),
    unmatchedByMemberId: uuid(),
    unmatchedByName: text(),
    unmatchReason: text(),
    unmatchBusinessDate: calendarDate(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.businessDate),
    index().on(t.importJobId),
    inProperty('payment_matches_property_fk', t),
    unique('payment_matches_organization_id_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'payment_matches_payment_fk',
      columns: [t.propertyId, t.paymentId],
      foreignColumns: [payments.propertyId, payments.id],
    }).onDelete('restrict'),
    uniqueIndex('payment_matches_active_payment')
      .on(t.paymentId)
      .where(sql`${t.unmatchedAt} is null`),
    check('payment_matches_rule', sql`(${t.how} = 'auto') = (${t.rule} is not null)`),
  ],
)

export const paymentMatchLines = pgTable(
  'payment_match_lines',
  {
    id: id(),
    organizationId: organizationId(),
    matchId: uuid().notNull(),
    statementLineId: uuid().notNull(),
    releasedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.matchId),
    foreignKey({
      name: 'payment_match_lines_match_fk',
      columns: [t.organizationId, t.matchId],
      foreignColumns: [paymentMatches.organizationId, paymentMatches.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payment_match_lines_line_fk',
      columns: [t.organizationId, t.statementLineId],
      foreignColumns: [statementLines.organizationId, statementLines.id],
    }).onDelete('restrict'),
    uniqueIndex('payment_match_lines_active_line')
      .on(t.statementLineId)
      .where(sql`${t.releasedAt} is null`),
  ],
)

export const statementLineSetAsides = pgTable(
  'statement_line_set_asides',
  {
    id: id(),
    organizationId: organizationId(),
    statementLineId: uuid().notNull(),
    // The hotel it was set aside at.
    propertyId: uuid().notNull(),
    category: setAsideCategoryEnum().notNull(),
    posTerminalId: uuid(),
    settlementDate: calendarDate(),
    settledTotal: amount(),
    // Brick 11b: the Paystack settlement it is (provider_settlements), once per settlement.
    providerSettlementId: uuid(),
    reason: text(),
    auto: boolean().notNull().default(false),
    importJobId: uuid(),
    byMemberId: uuid().notNull(),
    byName: text().notNull(),
    businessDate: calendarDate().notNull(),
    releasedAt: timestamptz(),
    releasedByMemberId: uuid(),
    releasedByName: text(),
    releaseReason: text(),
    // Stage 5 brick 7: a terminal or Paystack settlement's journal (card_settlement: Dr bank, Dr
    // card fees, Cr clearing), and its reversal when the line is brought back. Null with finance off.
    journalId: uuid(),
    releaseJournalId: uuid(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    index().on(t.importJobId),
    index().on(t.journalId),
    inProperty('statement_line_set_asides_property_fk', t),
    foreignKey({
      name: 'statement_line_set_asides_line_fk',
      columns: [t.organizationId, t.statementLineId],
      foreignColumns: [statementLines.organizationId, statementLines.id],
    }).onDelete('restrict'),
    uniqueIndex('statement_line_set_asides_active_line')
      .on(t.statementLineId)
      .where(sql`${t.releasedAt} is null`),
    uniqueIndex('statement_line_set_asides_settlement')
      .on(t.posTerminalId, t.settlementDate)
      .where(sql`${t.category} = 'terminal_settlement' and ${t.releasedAt} is null`),
    check(
      'statement_line_set_asides_settlement_fields',
      sql`(${t.category} = 'terminal_settlement') = (${t.posTerminalId} is not null and ${t.settlementDate} is not null)`,
    ),
    uniqueIndex('statement_line_set_asides_provider_settlement')
      .on(t.providerSettlementId)
      .where(sql`${t.releasedAt} is null`),
    check(
      'statement_line_set_asides_provider_settlement_fields',
      sql`(${t.category}::text = 'paystack_settlement') = (${t.providerSettlementId} is not null)`,
    ),
    // Text comparisons: the enum value is added in the same migration.
    check(
      'statement_line_set_asides_reason',
      sql`${t.auto} or ${t.category}::text in ('terminal_settlement', 'paystack_settlement') or ${t.reason} is not null`,
    ),
  ],
)

export const matchingSettings = pgTable(
  'matching_settings',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    dateWindowDays: integer().notNull().default(2),
    posFeeMaxPercent: numeric({ precision: 5, scale: 2, mode: 'string' }).notNull().default('0.50'),
    flagAfterDays: integer().notNull().default(2),
    ...timestamps,
  },
  (t) => [
    unique('matching_settings_property_unique').on(t.propertyId),
    index().on(t.organizationId),
    inProperty('matching_settings_property_fk', t),
    check('matching_settings_window', sql`${t.dateWindowDays} between 0 and 7`),
    check('matching_settings_fee', sql`${t.posFeeMaxPercent} between 0 and 5`),
    check('matching_settings_flag', sql`${t.flagAfterDays} between 1 and 30`),
  ],
)
