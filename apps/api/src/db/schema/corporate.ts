// Corporate accounts (spec: docs/specs/stage-1-city-ledger.md): group-level master data, so no
// property id. An account's number (CL-0001) comes from its group's counter, in order and never
// reused; names are unique among active accounts whatever the capitals, TINs among all of them. A
// credit limit above ₦0.00 needs a TIN (invoices carry it). Its rows are the lock (2e) every
// settlement and receipt takes, so the credit check is serialized per account.
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, archivedAt, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { ratePlans } from './rates.ts'
import { properties } from './tenancy.ts'

export const corporatePaysForEnum = pgEnum('corporate_pays_for', [
  'room_nights',
  'everything',
  'nothing',
])
// What Folio B pays on a stay (replaces brick 10's room_nights_folio).
export const stayRoutingEnum = pgEnum('stay_routing', ['none', 'room_nights', 'everything'])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

export const corporateAccounts = pgTable(
  'corporate_accounts',
  {
    id: id(),
    organizationId: organizationId(),
    number: integer().notNull(),
    name: text().notNull(),
    tin: text(),
    rcNumber: text(),
    billingAddress: text(),
    contactName: text(),
    // E.164; masked in audit events (NDPA).
    contactPhone: text(),
    billingEmail: text(),
    paysFor: corporatePaysForEnum().notNull().default('room_nights'),
    creditLimit: amount().notNull().default('0.00'),
    currency: currency(),
    paymentTermsDays: integer().notNull().default(30),
    // Stage 5 brick 4: statements and reminders by email (both this and the company's must be on).
    remindersOn: boolean().notNull().default(true),
    archivedAt: archivedAt(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    unique('corporate_accounts_organization_id_id_unique').on(t.organizationId, t.id),
    unique('corporate_accounts_number_unique').on(t.organizationId, t.number),
    uniqueIndex('corporate_accounts_active_name_unique')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    // The same number with or without its hyphen.
    uniqueIndex('corporate_accounts_tin_unique')
      .on(t.organizationId, sql`regexp_replace(${t.tin}, '[^0-9]', '', 'g')`)
      .where(sql`${t.tin} is not null`),
    check('corporate_accounts_credit_limit', sql`${t.creditLimit} >= 0`),
    check('corporate_accounts_credit_needs_tin', sql`${t.creditLimit} = 0 or ${t.tin} is not null`),
    check('corporate_accounts_terms', sql`${t.paymentTermsDays} between 0 and 120`),
    check('corporate_accounts_currency', sql`${t.currency} = 'NGN'`),
    check('corporate_accounts_name', sql`char_length(${t.name}) between 2 and 120`),
    check(
      'corporate_accounts_billing_address',
      sql`${t.billingAddress} is null or char_length(${t.billingAddress}) <= 200`,
    ),
  ],
)

// The next account number per group (upserted under its row lock when an account is created).
export const corporateAccountCounters = pgTable('corporate_account_counters', {
  organizationId: uuid()
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'restrict' }),
  nextNumber: integer().notNull().default(1),
  ...timestamps,
})

// A hotel's corporate-only plan linked to an account (a negotiated rate). Removing a link deletes
// the row: future bookings only; stays keep their plan and price, and the audit log keeps the link.
export const corporateAccountPlans = pgTable(
  'corporate_account_plans',
  {
    id: id(),
    organizationId: organizationId(),
    accountId: uuid().notNull(),
    propertyId: uuid().notNull(),
    ratePlanId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    index().on(t.ratePlanId),
    unique('corporate_account_plans_unique').on(t.accountId, t.ratePlanId),
    foreignKey({
      name: 'corporate_account_plans_account_fk',
      columns: [t.organizationId, t.accountId],
      foreignColumns: [corporateAccounts.organizationId, corporateAccounts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'corporate_account_plans_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'corporate_account_plans_plan_fk',
      columns: [t.propertyId, t.ratePlanId],
      foreignColumns: [ratePlans.propertyId, ratePlans.id],
    }).onDelete('restrict'),
  ],
)
