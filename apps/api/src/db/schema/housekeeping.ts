// Housekeeping (Stage 2). Assignments: one room for one attendant on one shift, the hotel's business
// date when assigned (spec: docs/specs/stage-2-assign-rooms.md). Statuses from docs/DOMAIN.md.
import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { calendarDate, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { rooms } from './rooms.ts'
import { properties } from './tenancy.ts'

export const assignmentStatusEnum = pgEnum('assignment_status', [
  'pending',
  'in_progress',
  'done',
  'inspected',
  'reclean',
])

export const assignments = pgTable(
  'assignments',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    // The shift: the hotel's business date when the room was assigned.
    businessDate: calendarDate().notNull(),
    roomId: uuid().notNull(),
    attendantMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    status: assignmentStatusEnum().notNull().default('pending'),
    // The room type's credits when assigned, so a settings change doesn't rewrite a shift's load.
    credits: numeric({ precision: 3, scale: 1, mode: 'string' }).notNull(),
    assignedByMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    assignedAt: timestamp({ withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'assignments_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'assignments_room_fk',
      columns: [t.propertyId, t.roomId],
      foreignColumns: [rooms.propertyId, rooms.id],
    }).onDelete('restrict'),
    // One attendant per room per shift.
    unique('assignments_room_shift_unique').on(t.propertyId, t.businessDate, t.roomId),
    index().on(t.organizationId),
    index().on(t.organizationId, t.propertyId, t.businessDate),
    index().on(t.attendantMemberId, t.businessDate),
    check('assignments_credits', sql`${t.credits} > 0`),
  ],
)
