// Housekeeping (Stage 2). Assignments: one room for one attendant on one shift, the hotel's business
// date when assigned (spec: docs/specs/stage-2-assign-rooms.md). Statuses from docs/DOMAIN.md.
// Brick 3 (spec: docs/specs/stage-2-attendant-rooms.md): the attendant's Start, Done and DND with
// their receipts (idempotent, from the phone's outbox), and checklists per room type.
// Brick 4 (spec: docs/specs/stage-2-inspections.md): the last inspection on each assignment, how
// many times it was sent back this shift, and pass / fail receipts beside Start, Done and DND.
import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { calendarDate, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { rooms, roomTypes } from './rooms.ts'
import { devices, properties } from './tenancy.ts'

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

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
    // Brick 3, by the phone's clock: started, done, and Do not disturb (cleared by Start).
    startedAt: timestamptz(),
    doneAt: timestamptz(),
    dndAt: timestamptz(),
    // Brick 4: the last inspection (pass or fail), by the inspector's device time.
    inspectedAt: timestamptz(),
    inspectedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    // How many times an inspection sent it back this shift (the board's count per attendant).
    failCount: smallint().notNull().default(0),
    // The last fail's items and note, shown on My rooms until it is done again.
    failItems: jsonb().$type<string[]>(),
    failNote: text(),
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
    index().on(t.inspectedByMemberId),
    // 0 only for a room carried onto Inspections (round 2): nobody cleaned it this shift.
    check('assignments_credits', sql`${t.credits} >= 0`),
    check('assignments_fail_count', sql`${t.failCount} >= 0`),
  ],
)

// Pass and fail (brick 4) are the inspector's; their receipts share the table and its keys.
export const progressStepEnum = pgEnum('assignment_progress_step', [
  'start',
  'done',
  'dnd',
  'pass',
  'fail',
])
export const progressOutcomeEnum = pgEnum('assignment_progress_outcome', [
  'applied',
  'unchanged',
  'superseded',
])

// One receipt per Start, Done, DND, pass or fail the server applied, keyed by the phone's idempotency key, so a
// resend from the outbox returns the first answer and changes nothing (decision 0009).
export const assignmentCommands = pgTable(
  'assignment_commands',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    assignmentId: uuid()
      .notNull()
      .references(() => assignments.id, { onDelete: 'restrict' }),
    idempotencyKey: uuid().notNull(),
    step: progressStepEnum().notNull(),
    // The phone's time; appliedAt is when the server received it.
    occurredAt: timestamptz().notNull(),
    appliedAt: timestamptz().notNull().defaultNow(),
    outcome: progressOutcomeEnum().notNull(),
    // Why a Done was superseded, for a resend to answer the same.
    message: text(),
    byMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'assignment_commands_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    unique('assignment_commands_organization_id_idempotency_key_unique').on(
      t.organizationId,
      t.idempotencyKey,
    ),
    index().on(t.assignmentId),
    index().on(t.organizationId, t.propertyId),
  ],
)

export const checklistKindEnum = pgEnum('checklist_kind', ['departure', 'stayover'])

// A room type's own checklist for one kind of clean (plan ⚑ 6). Without one, the standard list in
// @vento/shared applies. Items are short lines, 1–20 of them (checked in the API and here).
export const housekeepingChecklists = pgTable(
  'housekeeping_checklists',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    roomTypeId: uuid().notNull(),
    kind: checklistKindEnum().notNull(),
    items: jsonb().$type<string[]>().notNull(),
    itemCount: smallint().notNull(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'housekeeping_checklists_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'housekeeping_checklists_room_type_fk',
      columns: [t.propertyId, t.roomTypeId],
      foreignColumns: [roomTypes.propertyId, roomTypes.id],
    }).onDelete('restrict'),
    unique('housekeeping_checklists_room_type_kind_unique').on(t.roomTypeId, t.kind),
    index().on(t.organizationId),
    check('housekeeping_checklists_items', sql`${t.itemCount} between 1 and 20`),
    check(
      'housekeeping_checklists_count',
      sql`jsonb_typeof(${t.items}) = 'array' and jsonb_array_length(${t.items}) = ${t.itemCount}`,
    ),
  ],
)
