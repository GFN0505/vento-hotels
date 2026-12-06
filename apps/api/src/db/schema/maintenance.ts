// Faults and work orders (Stage 2 brick 7, spec: docs/specs/stage-2-work-orders.md). One row per
// fault reported at a hotel, numbered per hotel from its counter (never reused), with its photo in
// the private bucket (key of ids only). Its history is the audit log (`work_order.*` events).
import { sql } from 'drizzle-orm'
import {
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
import { amount, calendarDate, currency, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { rooms } from './rooms.ts'
import { devices, properties } from './tenancy.ts'

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

export const workOrderStatusEnum = pgEnum('work_order_status', [
  'open',
  'assigned',
  'in_progress',
  'resolved',
  'closed',
])
export const workOrderAreaEnum = pgEnum('work_order_area', ['room', 'public', 'kitchen', 'plant'])
export const workOrderCategoryEnum = pgEnum('work_order_category', [
  'ac',
  'plumbing',
  'electrical',
  'tv_internet',
  'door_lock',
  'furniture',
  'other',
])
export const workOrderPriorityEnum = pgEnum('work_order_priority', ['normal', 'urgent'])

// The next work order number per hotel (upserted under its row lock when a fault is reported).
export const workOrderCounters = pgTable(
  'work_order_counters',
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
      name: 'work_order_counters_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
  ],
)

export const workOrders = pgTable(
  'work_orders',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    number: integer().notNull(),
    status: workOrderStatusEnum().notNull().default('open'),
    priority: workOrderPriorityEnum().notNull().default('normal'),
    area: workOrderAreaEnum().notNull(),
    roomId: uuid(),
    location: text(),
    category: workOrderCategoryEnum().notNull(),
    title: text().notNull(),
    // Who reported it, by the phone's clock (an outbox report arrives later), and the business date.
    reportedByMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    reportedByName: text().notNull(),
    reportedAt: timestamptz().notNull(),
    reportedBusinessDate: calendarDate().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    // The device's id for the report: a resend finds the first result.
    idempotencyKey: uuid().notNull(),
    assigneeMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    assigneeName: text(),
    assignedAt: timestamptz(),
    startedAt: timestamptz(),
    resolvedAt: timestamptz(),
    resolvedBusinessDate: calendarDate(),
    resolvedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    resolvedByName: text(),
    resolutionNote: text(),
    // Money (plan ⚑ 13): what the repair cost, optional.
    cost: amount(),
    currency: currency(),
    closedAt: timestamptz(),
    // One photo, in the private bucket; its metadata stripped.
    photoKey: text(),
    photoContentType: text(),
    photoBytes: integer(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'work_orders_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'work_orders_room_fk',
      columns: [t.propertyId, t.roomId],
      foreignColumns: [rooms.propertyId, rooms.id],
    }).onDelete('restrict'),
    // A period of room_out_of_order points here with its hotel, so it can't name another hotel's.
    unique('work_orders_property_id_id_unique').on(t.propertyId, t.id),
    unique('work_orders_property_number_unique').on(t.propertyId, t.number),
    unique('work_orders_organization_id_idempotency_key_unique').on(
      t.organizationId,
      t.idempotencyKey,
    ),
    index().on(t.organizationId),
    index().on(t.organizationId, t.propertyId, t.status),
    index().on(t.roomId),
    check('work_orders_number', sql`${t.number} > 0`),
    check(
      'work_orders_target',
      sql`(${t.area} = 'room' and ${t.roomId} is not null and ${t.location} is null) or (${t.area} <> 'room' and ${t.roomId} is null and char_length(${t.location}) between 2 and 60)`,
    ),
    check('work_orders_title', sql`char_length(${t.title}) between 2 and 120`),
    check(
      'work_orders_note',
      sql`${t.resolutionNote} is null or char_length(${t.resolutionNote}) between 2 and 300`,
    ),
    check('work_orders_cost', sql`${t.cost} is null or ${t.cost} >= 0`),
    check(
      'work_orders_assignee',
      sql`${t.status} not in ('assigned', 'in_progress') or ${t.assigneeMemberId} is not null`,
    ),
  ],
)
