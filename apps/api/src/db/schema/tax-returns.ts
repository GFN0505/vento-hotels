// Tax returns and remittances (spec: docs/specs/stage-5-tax-returns.md). Due days are dated data
// (Vento's templates seeded by migration, To verify; a group's own rule once someone verifies or
// dates one). A return row exists once someone files it, with its figures frozen; unfiling stamps
// it once (vento_set_once) and a later filing is a new row. A remittance posts its own journal
// (source `tax_remittance`) and its reversal stamps it once with the reversing journal.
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
import { bankAccounts } from './finance.ts'
import { ledgerAccounts, ledgerJournals } from './ledger.ts'
import { payrollRuns } from './payroll.ts'
import { entities } from './tenancy.ts'

// Stage 5 brick 13: the payroll remittances, written by an approved run.
export const taxReturnKindEnum = pgEnum('tax_return_kind', [
  'vat',
  'consumption_tax',
  'wht',
  'paye',
  'pension',
  'nhf',
  'nsitf',
  'itf',
])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })
const ofJournal = (name: string, entity: AnyPgColumn, journal: AnyPgColumn) =>
  foreignKey({
    name,
    columns: [entity, journal],
    foreignColumns: [ledgerJournals.entityId, ledgerJournals.id],
  }).onDelete('restrict')

// Vento's due days: "day N of the following month" (the month's last day when shorter), per return
// kind and scope: VAT and WHT to NRS have no state; consumption tax and WHT to a state's IRS name
// the state. No organization; every value To verify.
export const taxDueRuleTemplates = pgTable(
  'tax_due_rule_templates',
  {
    id: id(),
    kind: taxReturnKindEnum().notNull(),
    stateCode: char({ length: 2 }),
    day: integer().notNull(),
    effectiveFrom: calendarDate().notNull(),
    source: text().notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('tax_due_rule_templates_unique').on(
      t.kind,
      sql`coalesce(${t.stateCode}, '')`,
      t.effectiveFrom,
    ),
    check('tax_due_rule_templates_day', sql`${t.day} between 1 and 31`),
  ],
)

// A group's due-day rule: copied from a template when someone verifies it (or dates a new one).
export const taxDueRules = pgTable(
  'tax_due_rules',
  {
    id: id(),
    organizationId: organizationId(),
    kind: taxReturnKindEnum().notNull(),
    stateCode: char({ length: 2 }),
    day: integer().notNull(),
    effectiveFrom: calendarDate().notNull(),
    source: text().notNull(),
    verifiedOn: calendarDate(),
    verifiedByMemberId: uuid(),
    verifiedByName: text(),
    verifiedSource: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.kind),
    uniqueIndex('tax_due_rules_unique').on(
      t.organizationId,
      t.kind,
      sql`coalesce(${t.stateCode}, '')`,
      t.effectiveFrom,
    ),
    check('tax_due_rules_day', sql`${t.day} between 1 and 31`),
    check(
      'tax_due_rules_verified',
      sql`(${t.verifiedOn} is null) = (${t.verifiedByName} is null)
        and (${t.verifiedOn} is null) = (${t.verifiedSource} is null)`,
    ),
  ],
)

// A filed return of a company for a month: VAT ('NRS'), consumption tax (a state) or WHT deducted
// (an authority: 'NRS' or a state). One active (not unfiled) per company, kind, scope and month.
export const taxReturns = pgTable(
  'tax_returns',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    kind: taxReturnKindEnum().notNull(),
    scope: text().notNull(),
    month: text().notNull(),
    // The payable account a payment debits (VAT output, the state's tax account, WHT payable).
    accountId: uuid().notNull(),
    toPay: amount().notNull(),
    currency: currency(),
    // TaxFigures (@vento/shared) as they were when filed.
    figures: jsonb().notNull(),
    preGoLive: boolean().notNull().default(false),
    reference: text(),
    // The company's latest business date when filed.
    filedOn: calendarDate().notNull(),
    filedByMemberId: uuid().notNull(),
    filedByName: text().notNull(),
    filedAt: timestamptz().notNull().defaultNow(),
    unfiledAt: timestamptz(),
    unfiledByMemberId: uuid(),
    unfiledByName: text(),
    unfileReason: text(),
    // Stage 5 brick 13: the approved payroll run a payroll remittance comes from.
    payrollRunId: uuid(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId, t.month),
    index().on(t.payrollRunId),
    foreignKey({
      name: 'tax_returns_payroll_run_fk',
      columns: [t.entityId, t.payrollRunId],
      foreignColumns: [payrollRuns.entityId, payrollRuns.id],
    }).onDelete('restrict'),
    index().on(t.accountId),
    foreignKey({
      name: 'tax_returns_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'tax_returns_account_fk',
      columns: [t.entityId, t.accountId],
      foreignColumns: [ledgerAccounts.entityId, ledgerAccounts.id],
    }).onDelete('restrict'),
    unique('tax_returns_entity_id_id_unique').on(t.entityId, t.id),
    unique('tax_returns_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    uniqueIndex('tax_returns_active_unique')
      .on(t.entityId, t.kind, t.scope, t.month)
      .where(sql`${t.unfiledAt} is null`),
    check('tax_returns_month', sql`${t.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
    // Compared as text: the migration that adds the payroll kinds can't use them in the same
    // transaction. A payroll remittance's scope is its state, PFA or authority.
    check(
      'tax_returns_scope',
      sql`case when ${t.kind}::text in ('vat', 'consumption_tax', 'wht')
        then ${t.scope} ~ '^(NRS|[A-Z]{2})$' and ${t.payrollRunId} is null
        else ${t.scope} ~ '^[^:]{1,80}$' and ${t.payrollRunId} is not null end`,
    ),
    check('tax_returns_scope_kind', sql`${t.kind}::text <> 'vat' or ${t.scope} = 'NRS'`),
    check('tax_returns_to_pay', sql`${t.toPay} >= 0`),
    check('tax_returns_naira', sql`${t.currency} = 'NGN'`),
    check(
      'tax_returns_unfiled',
      sql`(${t.unfiledAt} is null) = (${t.unfiledByName} is null)
        and (${t.unfiledAt} is null) = (${t.unfileReason} is null)`,
    ),
  ],
)

// A payment recorded on a filed return, from one of the company's naira bank accounts. Reversed
// once, by a reversing journal.
export const taxRemittances = pgTable(
  'tax_remittances',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    returnId: uuid().notNull(),
    amount: amount().notNull(),
    currency: currency(),
    paidOn: calendarDate().notNull(),
    bankAccountId: uuid().notNull(),
    receiptNumber: text().notNull(),
    // The receipt file in the private bucket (an image or a PDF).
    receiptKey: text(),
    receiptContentType: text(),
    journalId: uuid().notNull(),
    byMemberId: uuid().notNull(),
    byName: text().notNull(),
    reversedAt: timestamptz(),
    reversedByMemberId: uuid(),
    reversedByName: text(),
    reverseReason: text(),
    reversalJournalId: uuid(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId),
    index().on(t.returnId),
    index().on(t.bankAccountId),
    index().on(t.journalId),
    index().on(t.reversalJournalId),
    foreignKey({
      name: 'tax_remittances_return_fk',
      columns: [t.entityId, t.returnId],
      foreignColumns: [taxReturns.entityId, taxReturns.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'tax_remittances_bank_fk',
      columns: [t.entityId, t.bankAccountId],
      foreignColumns: [bankAccounts.entityId, bankAccounts.id],
    }).onDelete('restrict'),
    ofJournal('tax_remittances_journal_fk', t.entityId, t.journalId),
    ofJournal('tax_remittances_reversal_journal_fk', t.entityId, t.reversalJournalId),
    unique('tax_remittances_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    check('tax_remittances_amount', sql`${t.amount} > 0`),
    check('tax_remittances_naira', sql`${t.currency} = 'NGN'`),
    check('tax_remittances_receipt', sql`char_length(${t.receiptNumber}) between 1 and 60`),
    check(
      'tax_remittances_reversed',
      sql`(${t.reversedAt} is null) = (${t.reversedByName} is null)
        and (${t.reversedAt} is null) = (${t.reverseReason} is null)
        and (${t.reversedAt} is null) = (${t.reversalJournalId} is null)`,
    ),
  ],
)
