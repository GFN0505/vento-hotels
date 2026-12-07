// Lost and found (Stage 2 brick 11, spec: docs/specs/stage-2-lost-and-found.md). One row per found
// item at a hotel, numbered per hotel from its counter (never reused), found in a room (linked to
// the stay it came from) or a place, with its photo in the private bucket (key of ids only). Its
// history is the audit log (`lost_item.*` events). An item with ID documents loses its photo when it
// is returned or destroyed (photo_deleted_at); nothing is ever deleted automatically.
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

export const lostItemStatusEnum = pgEnum('lost_item_status', ['stored', 'returned', 'disposed'])
export const lostItemDisposalEnum = pgEnum('lost_item_disposal', ['disposed', 'destroyed'])

// The next LF number per hotel (upserted under its row lock when an item is logged).
export const lostItemCounters = pgTable(
  'lost_item_counters',
  {
    propertyId: uuid().primaryKey(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    nextNumber: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'lost_item_counters_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    index().on(t.organizationId),
  ],
)

export const lostItems = pgTable(
  'lost_items',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    number: integer().notNull(),
    status: lostItemStatusEnum().notNull().default('stored'),
    description: text().notNull(),
    // Where it was found: a room of the hotel, or a place ("Lobby").
    roomId: uuid(),
    place: text(),
    // Where it is kept now ("Housekeeping office, shelf B").
    storage: text().notNull(),
    idDocuments: boolean().notNull().default(false),
    // The guest in the room, else the last stay to leave it within 3 days (rule 2).
    stayId: uuid(),
    foundByMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    foundByName: text().notNull(),
    // The phone's time (kept within 5 minutes ahead and 7 days back), and the hotel's business date
    // when it reached the server.
    foundAt: timestamptz().notNull(),
    foundBusinessDate: calendarDate().notNull(),
    // Found date + the group's retention days, fixed when logged (plan ⚑ 15).
    keptUntil: calendarDate().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    idempotencyKey: uuid().notNull(),
    // A hash of what the device asked for: a resend with the same key must ask for the same item.
    requestHash: text().notNull(),
    // One photo, in the private bucket; its metadata stripped.
    photoKey: text(),
    photoContentType: text(),
    photoBytes: integer(),
    // An ID document's photo deleted from storage when the item was returned or destroyed.
    photoDeletedAt: timestamptz(),
    // Guest contacted (the item stays stored).
    contactedAt: timestamptz(),
    contactedByName: text(),
    contactNote: text(),
    // Returned or disposed: closed.
    closedAt: timestamptz(),
    closedBusinessDate: calendarDate(),
    closedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    closedByName: text(),
    returnedTo: text(),
    disposal: lostItemDisposalEnum(),
    closeNote: text(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'lost_items_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'lost_items_room_fk',
      columns: [t.propertyId, t.roomId],
      foreignColumns: [rooms.propertyId, rooms.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'lost_items_stay_fk',
      columns: [t.propertyId, t.stayId],
      foreignColumns: [stays.propertyId, stays.id],
    }).onDelete('restrict'),
    unique('lost_items_property_number_unique').on(t.propertyId, t.number),
    unique('lost_items_organization_id_idempotency_key_unique').on(
      t.organizationId,
      t.idempotencyKey,
    ),
    index().on(t.organizationId),
    index().on(t.organizationId, t.propertyId, t.status),
    index().on(t.roomId),
    index().on(t.stayId),
    // The room page's card: a room's items on the business date.
    index().on(t.propertyId, t.foundBusinessDate, t.roomId),
    check('lost_items_number', sql`${t.number} > 0`),
    check(
      'lost_items_where',
      sql`(${t.roomId} is not null and ${t.place} is null) or (${t.roomId} is null and char_length(${t.place}) between 2 and 60)`,
    ),
    check('lost_items_description', sql`char_length(${t.description}) between 2 and 80`),
    check('lost_items_storage', sql`char_length(${t.storage}) between 2 and 60`),
    check(
      'lost_items_closed',
      sql`(${t.status} = 'stored' and ${t.closedAt} is null and ${t.disposal} is null and ${t.returnedTo} is null) or (${t.status} = 'returned' and ${t.closedAt} is not null and ${t.returnedTo} is not null and ${t.disposal} is null) or (${t.status} = 'disposed' and ${t.closedAt} is not null and ${t.disposal} is not null and ${t.returnedTo} is null)`,
    ),
    // ID documents are never simply disposed: destroyed, or returned.
    check(
      'lost_items_id_documents',
      sql`not ${t.idDocuments} or ${t.disposal} is null or ${t.disposal} = 'destroyed'`,
    ),
  ],
)
