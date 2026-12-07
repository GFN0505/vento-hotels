// Power and diesel log (Stage 2 brick 12, spec: docs/specs/stage-2-power-log.md). A hotel's
// generators (a name and a tank size, archived never deleted), one reading per hotel per business
// date (saving again replaces it; the audit log keeps before and after), and the hotel's diesel
// target per occupied room. A delivery is the diesel added on a date with its price per litre.
import { sql } from 'drizzle-orm'
import {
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
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, archivedAt, calendarDate, currency, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { devices, properties } from './tenancy.ts'

export const powerLogOutcomeEnum = pgEnum('power_log_outcome', ['applied', 'superseded'])

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })
// Hours, kWh and litres: one decimal place, read and written as a string.
const quantity = () => numeric({ precision: 10, scale: 1, mode: 'string' })

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

export const powerGenerators = pgTable(
  'power_generators',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    name: text().notNull(),
    tankLitres: integer().notNull(),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'power_generators_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    index().on(t.organizationId),
    index().on(t.propertyId),
    check('power_generators_name', sql`char_length(${t.name}) between 2 and 60`),
    check('power_generators_tank', sql`${t.tankLitres} between 1 and 1000000`),
  ],
)

export const powerLogDays = pgTable(
  'power_log_days',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    businessDate: calendarDate().notNull(),
    gridHours: quantity().notNull(),
    // Total across the generators.
    generatorHours: quantity().notNull(),
    solarKwh: quantity().notNull(),
    dieselUsed: quantity().notNull(),
    dieselAdded: quantity().notNull(),
    // With diesel added only: the delivery's price and supplier.
    pricePerLitre: amount(),
    currency: currency(),
    supplier: text(),
    // The tank level measured at the end of the day.
    dip: quantity(),
    note: text(),
    savedByMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    savedByName: text().notNull(),
    // The device's time of the write in force: an older write for the date is kept out.
    savedAt: timestamptz().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    // The key of the write in force (every key's answer is in power_log_saves).
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'power_log_days_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    unique('power_log_days_one_per_date').on(t.propertyId, t.businessDate),
    index().on(t.organizationId, t.propertyId, t.businessDate),
    check(
      'power_log_days_quantities',
      sql`${t.gridHours} between 0 and 24 and ${t.generatorHours} >= 0 and ${t.solarKwh} >= 0 and ${t.dieselUsed} >= 0 and ${t.dieselAdded} >= 0 and (${t.dip} is null or ${t.dip} >= 0)`,
    ),
    check(
      'power_log_days_delivery',
      sql`(${t.dieselAdded} > 0) = (${t.pricePerLitre} is not null) and (${t.pricePerLitre} is null or ${t.pricePerLitre} > 0) and (${t.supplier} is null or ${t.dieselAdded} > 0)`,
    ),
    check('power_log_days_currency', sql`${t.currency} = 'NGN'`),
  ],
)

// Every key a device sent and what it got (append-only): a late retry of a key, even one whose
// reading was replaced since, gets the same answer; the same key asking for anything else (another
// hotel, date or figures, by `request_hash`) is refused IDEMPOTENCY_CONFLICT. Refusals are not
// kept: a retry is checked again.
export const powerLogSaves = pgTable(
  'power_log_saves',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    businessDate: calendarDate().notNull(),
    idempotencyKey: uuid().notNull(),
    requestHash: text().notNull(),
    outcome: powerLogOutcomeEnum().notNull(),
    // The superseded answer's words, to give again.
    message: text(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'power_log_saves_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    unique('power_log_saves_key_unique').on(t.organizationId, t.idempotencyKey),
    index().on(t.propertyId, t.businessDate),
  ],
)

// One row per hotel once a target is set. Keyed by property_id, with no id of its own: a hotel has
// at most one target, its row is only ever upserted on that key, nothing points at it, and its
// history is the audit log (power_target.changed), so a surrogate UUID would add nothing.
export const powerTargets = pgTable(
  'power_targets',
  {
    propertyId: uuid().primaryKey(),
    organizationId: organizationId(),
    perOccupiedRoom: amount(),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'power_targets_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    index().on(t.organizationId),
    check('power_targets_amount', sql`${t.perOccupiedRoom} is null or ${t.perOccupiedRoom} > 0`),
  ],
)
