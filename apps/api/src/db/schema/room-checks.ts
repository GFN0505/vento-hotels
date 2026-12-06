// Room checks and discrepancies (Stage 2 brick 8, spec: docs/specs/stage-2-room-checks.md). A room
// check is one floor walked at one check time on one calendar day: what the checker found in each
// room, and what the system said at the phone's check time (compared on the server, plan ⚑ 7). Each
// difference is a discrepancy, open until a GM or owner resolves it with a reason. Due, late and
// missed checks are worked out on read; nothing is stored for a check not done.
import { sql } from 'drizzle-orm'
import {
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
import { calendarDate, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { stays } from './reservations.ts'
import { rooms } from './rooms.ts'
import { devices, properties } from './tenancy.ts'

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

// One room as checked: what was found, and what the system said at the check time.
export type RoomCheckMark = {
  roomId: string
  number: string
  found: 'occupied' | 'vacant'
  system: 'occupied' | 'vacant'
}

export const roomChecks = pgTable(
  'room_checks',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    floor: integer().notNull(),
    // The check: its calendar day and wall-clock time in the hotel's time zone.
    checkDate: calendarDate().notNull(),
    slot: text().notNull(),
    // By the phone's clock (the comparison's time), and when the server received it.
    checkedAt: timestamptz().notNull(),
    receivedAt: timestamptz().notNull().defaultNow(),
    // The hotel's business date when the server received it.
    businessDate: calendarDate().notNull(),
    byMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    byName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    // The phone's key: a resend finds this check and changes nothing (decision 0009).
    idempotencyKey: uuid().notNull(),
    marks: jsonb().$type<RoomCheckMark[]>().notNull(),
    roomCount: integer().notNull(),
    differences: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'room_checks_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    unique('room_checks_organization_id_idempotency_key_unique').on(
      t.organizationId,
      t.idempotencyKey,
    ),
    unique('room_checks_property_id_id_unique').on(t.propertyId, t.id),
    index().on(t.organizationId),
    index().on(t.organizationId, t.propertyId, t.checkDate, t.slot),
    check('room_checks_slot', sql`${t.slot} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
    check(
      'room_checks_counts',
      sql`${t.roomCount} > 0 and ${t.differences} between 0 and ${t.roomCount}`,
    ),
  ],
)

export const roomDiscrepancyKindEnum = pgEnum('room_discrepancy_kind', ['skipper', 'sleeper'])
export const roomDiscrepancyStatusEnum = pgEnum('room_discrepancy_status', ['open', 'resolved'])

export const roomDiscrepancies = pgTable(
  'room_discrepancies',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    roomCheckId: uuid().notNull(),
    roomId: uuid().notNull(),
    kind: roomDiscrepancyKindEnum().notNull(),
    status: roomDiscrepancyStatusEnum().notNull().default('open'),
    // A sleeper's stay: the one the system had in the room at the check time.
    stayId: uuid(),
    // Snapshots for the words: "Room 406 · shown vacant, found used at 10:00 (attendant: Blessing Udo)".
    roomNumber: text().notNull(),
    roomTypeName: text().notNull(),
    slot: text().notNull(),
    checkedAt: timestamptz().notNull(),
    checkedByMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    checkedByName: text().notNull(),
    // The hotel's business date when it was found: the owner's report lists it there.
    businessDate: calendarDate().notNull(),
    resolvedAt: timestamptz(),
    resolvedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    resolvedByName: text(),
    resolution: text(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'room_discrepancies_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'room_discrepancies_check_fk',
      columns: [t.propertyId, t.roomCheckId],
      foreignColumns: [roomChecks.propertyId, roomChecks.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'room_discrepancies_room_fk',
      columns: [t.propertyId, t.roomId],
      foreignColumns: [rooms.propertyId, rooms.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'room_discrepancies_stay_fk',
      columns: [t.propertyId, t.stayId],
      foreignColumns: [stays.propertyId, stays.id],
    }).onDelete('restrict'),
    unique('room_discrepancies_check_room_unique').on(t.roomCheckId, t.roomId),
    index().on(t.organizationId),
    index().on(t.organizationId, t.propertyId, t.status),
    index().on(t.roomId),
    check(
      'room_discrepancies_resolved',
      sql`(${t.status} = 'resolved') = (${t.resolvedAt} is not null and ${t.resolvedByMemberId} is not null and ${t.resolvedByName} is not null and ${t.resolution} is not null)`,
    ),
    check(
      'room_discrepancies_resolution',
      sql`${t.resolution} is null or char_length(${t.resolution}) between 3 and 200`,
    ),
    check('room_discrepancies_stay', sql`${t.kind} = 'sleeper' or ${t.stayId} is null`),
  ],
)
