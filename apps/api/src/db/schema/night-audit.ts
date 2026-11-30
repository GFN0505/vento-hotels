// Night audit (spec: docs/specs/stage-1-night-audit.md, decision 0036). A run is one hotel's audit of
// one business date (unique per hotel and date, so two people pressing Run get one run); its status
// only moves forward (posting ↔ interrupted, then completed; the migration's trigger). A day close is
// the frozen figures of a closed business date, insert-only (vento_forbid_update_delete). Member ids
// carry no foreign keys and names are snapshots (decision 0018).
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
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, calendarDate, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { devices, properties } from './tenancy.ts'

export const nightAuditStatusEnum = pgEnum('night_audit_status', [
  'posting',
  'interrupted',
  'completed',
])
export const nightAuditStepEnum = pgEnum('night_audit_step', ['posting', 'closing'])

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

export const nightAuditRuns = pgTable(
  'night_audit_runs',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    businessDate: calendarDate().notNull(),
    status: nightAuditStatusEnum().notNull().default('posting'),
    step: nightAuditStepEnum().notNull().default('posting'),
    startedByMemberId: uuid().notNull(),
    startedByUserId: text().notNull(),
    startedByName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    deviceName: text(),
    startedAt: timestamptz().notNull(),
    staysTotal: integer().notNull().default(0),
    staysDone: integer().notNull().default(0),
    nightsPosted: integer().notNull().default(0),
    grossPosted: amount().notNull().default('0.00'),
    errorCode: text(),
    completedAt: timestamptz(),
    dayCloseId: uuid(),
    idempotencyKey: uuid().notNull(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    inProperty('night_audit_runs_property_fk', t),
    unique('night_audit_runs_property_id_id_unique').on(t.propertyId, t.id),
    unique('night_audit_runs_one_per_date').on(t.propertyId, t.businessDate),
    unique('night_audit_runs_key_unique').on(t.organizationId, t.idempotencyKey),
    check(
      'night_audit_runs_completed',
      sql`(${t.status} = 'completed') = (${t.completedAt} is not null and ${t.dayCloseId} is not null)`,
    ),
    check(
      'night_audit_runs_progress',
      sql`${t.staysDone} >= 0 and ${t.staysTotal} >= 0 and ${t.nightsPosted} >= 0`,
    ),
  ],
)

export const dayCloses = pgTable(
  'day_closes',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    businessDate: calendarDate().notNull(),
    // The owning company that day and its VAT registration (Stage 5 posts its journal from these).
    entityId: uuid().notNull(),
    entityName: text().notNull(),
    vatRegistered: boolean().notNull(),
    runId: uuid().notNull(),
    closedAt: timestamptz().notNull(),
    closedByMemberId: uuid().notNull(),
    closedByName: text().notNull(),
    firstClose: boolean().notNull(),
    // Counts and amounts only, never guest personal data (schemaVersion inside).
    figures: jsonb().notNull(),
    currency: char({ length: 3 }).notNull().default('NGN'),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.businessDate),
    inProperty('day_closes_property_fk', t),
    unique('day_closes_one_per_date').on(t.propertyId, t.businessDate),
    foreignKey({
      name: 'day_closes_run_fk',
      columns: [t.propertyId, t.runId],
      foreignColumns: [nightAuditRuns.propertyId, nightAuditRuns.id],
    }).onDelete('restrict'),
    check('day_closes_currency', sql`${t.currency} = 'NGN'`),
  ],
)
