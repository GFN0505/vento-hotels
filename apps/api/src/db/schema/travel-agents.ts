// Travel agents (spec: docs/specs/stage-4-travel-agents.md): group-level master data, so no
// property id. Names are unique among active agents whatever the capitals (an archived name is free
// again). The commission % is for the record only, copied onto each booking. Archived, never
// deleted: bookings keep pointing at it.
import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { archivedAt, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { corporateAccounts } from './corporate.ts'
import { ratePlans } from './rates.ts'
import { properties } from './tenancy.ts'

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

// A percentage 0–30 with two places (not money).
export const commissionPercent = () => numeric({ precision: 5, scale: 2, mode: 'string' })

export const travelAgents = pgTable(
  'travel_agents',
  {
    id: id(),
    organizationId: organizationId(),
    name: text().notNull(),
    contactName: text(),
    // E.164; masked in audit events (NDPA).
    phone: text(),
    email: text(),
    iataNumber: text(),
    commissionPercent: commissionPercent(),
    notes: text(),
    // Stage 5 brick 3 (plan ⚑ 7): the corporate account the agency pays through. A booking for the
    // agent bills its stays to it, so credit limits, settlement and invoices work as for a company.
    billsToAccountId: uuid(),
    archivedAt: archivedAt(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    unique('travel_agents_organization_id_id_unique').on(t.organizationId, t.id),
    uniqueIndex('travel_agents_active_name_unique')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('travel_agents_name', sql`char_length(${t.name}) between 2 and 120`),
    check(
      'travel_agents_commission',
      sql`${t.commissionPercent} is null or ${t.commissionPercent} between 0 and 30`,
    ),
    check('travel_agents_iata', sql`${t.iataNumber} is null or ${t.iataNumber} ~ '^[0-9]{7,8}$'`),
    foreignKey({
      name: 'travel_agents_bills_to_fk',
      columns: [t.organizationId, t.billsToAccountId],
      foreignColumns: [corporateAccounts.organizationId, corporateAccounts.id],
    }).onDelete('restrict'),
    index().on(t.billsToAccountId).where(sql`${t.billsToAccountId} is not null`),
    check('travel_agents_notes', sql`${t.notes} is null or char_length(${t.notes}) <= 500`),
  ],
)

// A hotel's corporate-only plan linked to an agent, as corporate_account_plans links it to an
// account. Unlinking deletes the row: future bookings only; the audit log keeps the link.
export const travelAgentPlans = pgTable(
  'travel_agent_plans',
  {
    id: id(),
    organizationId: organizationId(),
    agentId: uuid().notNull(),
    propertyId: uuid().notNull(),
    ratePlanId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    index().on(t.ratePlanId),
    unique('travel_agent_plans_unique').on(t.agentId, t.ratePlanId),
    foreignKey({
      name: 'travel_agent_plans_agent_fk',
      columns: [t.organizationId, t.agentId],
      foreignColumns: [travelAgents.organizationId, travelAgents.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'travel_agent_plans_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'travel_agent_plans_plan_fk',
      columns: [t.propertyId, t.ratePlanId],
      foreignColumns: [ratePlans.propertyId, ratePlans.id],
    }).onDelete('restrict'),
  ],
)
