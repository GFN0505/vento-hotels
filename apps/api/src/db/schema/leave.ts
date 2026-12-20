// Leave (spec: docs/specs/stage-5-leave.md). Each company's yearly days per paid leave type (Vento's
// defaults until saved); requests, one per employee and span of days, `pending → approved | declined`
// and `pending | approved → cancelled`, each decision with who and when; and the days already taken
// in a year before Vento, brought in with the employees import.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { calendarDate, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { employees } from './employees.ts'
import { importJobs } from './matching.ts'
import { entities } from './tenancy.ts'

export const leaveTypeEnum = pgEnum('leave_type', [
  'annual',
  'sick',
  'maternity',
  'paternity',
  'compassionate',
  'unpaid',
])
export const leaveStatusEnum = pgEnum('leave_status', [
  'pending',
  'approved',
  'declined',
  'cancelled',
])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const ofEmployee = (name: string, t: { organizationId: AnyPgColumn; employeeId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.employeeId],
    foreignColumns: [employees.organizationId, employees.id],
  }).onDelete('restrict')

export const leaveEntitlements = pgTable(
  'leave_entitlements',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    type: leaveTypeEnum().notNull(),
    daysPerYear: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('leave_entitlements_unique').on(t.organizationId, t.entityId, t.type),
    foreignKey({
      name: 'leave_entitlements_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    check(
      'leave_entitlements_days',
      sql`${t.daysPerYear} between 0 and 365 and ${t.type} <> 'unpaid'`,
    ),
  ],
)

export const leaveRequests = pgTable(
  'leave_requests',
  {
    id: id(),
    organizationId: organizationId(),
    employeeId: uuid().notNull(),
    type: leaveTypeEnum().notNull(),
    firstDay: calendarDate().notNull(),
    lastDay: calendarDate().notNull(),
    days: integer().notNull(),
    note: text(),
    status: leaveStatusEnum().notNull().default('pending'),
    version: integer().notNull().default(1),
    enteredByMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    enteredByName: text().notNull(),
    decidedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    decidedByName: text(),
    decidedAt: timestamp({ withTimezone: true, mode: 'date' }),
    decisionReason: text(),
    // The owner approved what she entered herself (decision 0041).
    selfApproved: boolean().notNull().default(false),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('leave_requests_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    index().on(t.organizationId, t.employeeId, t.firstDay),
    index().on(t.organizationId, t.status),
    ofEmployee('leave_requests_employee_fk', t),
    check(
      'leave_requests_days',
      sql`${t.lastDay} >= ${t.firstDay} and ${t.days} = (${t.lastDay} - ${t.firstDay}) + 1
        and extract(year from ${t.firstDay}) = extract(year from ${t.lastDay})`,
    ),
    check('leave_requests_decided', sql`(${t.status} = 'pending') = (${t.decidedAt} is null)`),
  ],
)

export const leaveBroughtIn = pgTable(
  'leave_brought_in',
  {
    id: id(),
    organizationId: organizationId(),
    employeeId: uuid().notNull(),
    year: integer().notNull(),
    type: leaveTypeEnum().notNull(),
    daysTaken: integer().notNull(),
    importJobId: uuid().references(() => importJobs.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('leave_brought_in_unique').on(t.employeeId, t.year, t.type),
    index().on(t.importJobId),
    ofEmployee('leave_brought_in_employee_fk', t),
    check('leave_brought_in_days', sql`${t.daysTaken} between 0 and 365`),
  ],
)
