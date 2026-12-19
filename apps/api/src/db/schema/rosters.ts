// Rosters and attendance (spec: docs/specs/stage-5-rosters.md). Per hotel: its shift times and grace
// (one row, defaults until saved). A roster is one department's week at a hotel, `draft` then
// `published`; its shifts are one per employee per day. Clock-in PINs are per employee (hashed, with
// the offline key the device checks against, and the sign-in PIN's lockout counters). Clock events
// are what the hotel's registered devices sent, append-only, with the device's time and Vento's;
// attendance corrections are append-only too: the latest for a person and day stands.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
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
import { calendarDate, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { employees } from './employees.ts'
import { ledgerDepartmentEnum } from './ledger.ts'
import { devices, properties } from './tenancy.ts'

export const shiftKindEnum = pgEnum('shift_kind', ['morning', 'afternoon', 'night'])
export const rosterStatusEnum = pgEnum('roster_status', ['draft', 'published'])
export const clockKindEnum = pgEnum('clock_kind', ['in', 'out'])

export type ShiftTimesColumn = Record<
  'morning' | 'afternoon' | 'night',
  { start: string; end: string }
>

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })
const ofProperty = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')
const ofEmployee = (name: string, t: { organizationId: AnyPgColumn; employeeId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.employeeId],
    foreignColumns: [employees.organizationId, employees.id],
  }).onDelete('restrict')

export const rosterSettings = pgTable(
  'roster_settings',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    shifts: jsonb().$type<ShiftTimesColumn>().notNull(),
    graceMinutes: integer().notNull().default(15),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('roster_settings_property_unique').on(t.organizationId, t.propertyId),
    ofProperty('roster_settings_property_fk', t),
    check('roster_settings_grace', sql`${t.graceMinutes} between 0 and 120`),
  ],
)

export const rosters = pgTable(
  'rosters',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    department: ledgerDepartmentEnum().notNull(),
    // Always a Monday.
    weekStart: calendarDate().notNull(),
    status: rosterStatusEnum().notNull().default('draft'),
    version: integer().notNull().default(1),
    publishedAt: timestamptz(),
    publishedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    createdByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    // Saves after publishing, each audited.
    changesAfterPublish: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    unique('rosters_organization_id_id_unique').on(t.organizationId, t.id),
    uniqueIndex('rosters_week_unique').on(
      t.organizationId,
      t.propertyId,
      t.department,
      t.weekStart,
    ),
    index().on(t.organizationId, t.propertyId, t.weekStart),
    ofProperty('rosters_property_fk', t),
    check('rosters_monday', sql`extract(isodow from ${t.weekStart}) = 1`),
    check('rosters_published', sql`(${t.status} = 'published') = (${t.publishedAt} is not null)`),
  ],
)

export const rosterShifts = pgTable(
  'roster_shifts',
  {
    id: id(),
    organizationId: organizationId(),
    rosterId: uuid().notNull(),
    employeeId: uuid().notNull(),
    date: calendarDate().notNull(),
    shift: shiftKindEnum().notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('roster_shifts_unique').on(t.rosterId, t.employeeId, t.date),
    index().on(t.organizationId, t.employeeId, t.date),
    foreignKey({
      name: 'roster_shifts_roster_fk',
      columns: [t.organizationId, t.rosterId],
      foreignColumns: [rosters.organizationId, rosters.id],
    }).onDelete('cascade'),
    ofEmployee('roster_shifts_employee_fk', t),
  ],
)

export const clockPins = pgTable(
  'clock_pins',
  {
    id: id(),
    organizationId: organizationId(),
    employeeId: uuid().notNull(),
    pinHash: text().notNull(),
    // "salt:key" (devices/offline-key.ts): the device checks a PIN offline against a hash of it.
    offlineKey: text().notNull(),
    failedAttempts: integer().notNull().default(0),
    lockedUntil: timestamptz(),
    lockCount: integer().notNull().default(0),
    setByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('clock_pins_employee_unique').on(t.organizationId, t.employeeId),
    ofEmployee('clock_pins_employee_fk', t),
  ],
)

export const clockEvents = pgTable(
  'clock_events',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    employeeId: uuid().notNull(),
    kind: clockKindEnum().notNull(),
    // The time attendance uses: the device's, unless it was ahead of Vento (then Vento's).
    at: timestamptz().notNull(),
    deviceAt: timestamptz().notNull(),
    timeReplaced: boolean().notNull().default(false),
    // Made with no connection: the PIN was checked on the device, not by Vento (decision 0042).
    offline: boolean().notNull().default(false),
    deviceId: uuid()
      .notNull()
      .references(() => devices.id, { onDelete: 'restrict' }),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('clock_events_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    index().on(t.organizationId, t.propertyId, t.at),
    index().on(t.organizationId, t.employeeId, t.at),
    ofProperty('clock_events_property_fk', t),
    ofEmployee('clock_events_employee_fk', t),
  ],
)

export const attendanceCorrections = pgTable(
  'attendance_corrections',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    employeeId: uuid().notNull(),
    date: calendarDate().notNull(),
    clockIn: timestamptz(),
    clockOut: timestamptz(),
    reason: text().notNull(),
    correctedByMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    correctedByName: text().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.date),
    index().on(t.organizationId, t.employeeId, t.date),
    ofProperty('attendance_corrections_property_fk', t),
    ofEmployee('attendance_corrections_employee_fk', t),
    check('attendance_corrections_out', sql`${t.clockOut} is null or ${t.clockIn} is not null`),
    check('attendance_corrections_reason', sql`char_length(${t.reason}) between 3 and 200`),
  ],
)
