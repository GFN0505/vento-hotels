// Quick turns and the follow-up on exceptions (Stage 2 brick 9, spec:
// docs/specs/stage-2-quick-turns.md). The exceptions themselves stay derived from audit events and
// the matching state; these tables hold only what people add: the group's quick-turn threshold, a
// follow-up per exception (reviewed or not) with its append-only notes, and the device keys that
// make each write idempotent.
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
import { calendarDate, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { properties } from './tenancy.ts'

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

// One row per group once someone changes a setting; absent means the defaults in @vento/shared.
export const groupSettings = pgTable(
  'group_settings',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    quickTurnHours: integer().notNull().default(4),
    // Stage 2 brick 11 (plan ⚑ 15): how long found items are kept before Due to dispose.
    lostItemRetentionDays: integer().notNull().default(90),
    // Stage 6 brick 1c: questions each person may ask Ask Vento per day (ASK_VENTO_DAILY_QUESTIONS_*).
    askVentoDailyQuestions: integer().notNull().default(40),
    // Stage 6 test fixes (D51): how far (±%) a market FX rate may sit from the CBN rate before
    // finance is asked to check it (MARKET_RATE_TOLERANCE_PERCENT_DEFAULT).
    marketRateTolerancePercent: integer().notNull().default(20),
    ...timestamps,
  },
  (t) => [
    unique('group_settings_organization_id_unique').on(t.organizationId),
    check('group_settings_quick_turn_hours', sql`${t.quickTurnHours} between 1 and 12`),
    check(
      'group_settings_lost_item_retention_days',
      sql`${t.lostItemRetentionDays} between 30 and 365`,
    ),
    check(
      'group_settings_ask_vento_daily_questions',
      sql`${t.askVentoDailyQuestions} between 1 and 500`,
    ),
    check(
      'group_settings_market_rate_tolerance',
      sql`${t.marketRateTolerancePercent} between 1 and 100`,
    ),
  ],
)

// One per exception that someone followed up, keyed by the exception's stable id (its audit event,
// or an unmatched payment's own id) at one hotel. Reviewed is a state; Reopen clears it.
export const exceptionFollowUps = pgTable(
  'exception_follow_ups',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    exceptionId: uuid().notNull(),
    // The report's business date it is listed on.
    businessDate: calendarDate().notNull(),
    reviewedAt: timestamptz(),
    reviewedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    reviewedByName: text(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'exception_follow_ups_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    unique('exception_follow_ups_exception_unique').on(
      t.organizationId,
      t.propertyId,
      t.exceptionId,
    ),
    index().on(t.organizationId, t.propertyId, t.businessDate),
    check(
      'exception_follow_ups_reviewed',
      sql`(${t.reviewedAt} is null) = (${t.reviewedByName} is null)`,
    ),
  ],
)

// Append-only: a note is never edited or removed.
export const exceptionNotes = pgTable(
  'exception_notes',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    followUpId: uuid()
      .notNull()
      .references(() => exceptionFollowUps.id, { onDelete: 'restrict' }),
    text: text().notNull(),
    byMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    byName: text().notNull(),
    // The GM it was sent to (Ask), else null.
    toMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    toName: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.followUpId, t.createdAt),
    check('exception_notes_text', sql`char_length(${t.text}) between 2 and 500`),
  ],
)

export const exceptionCommandEnum = pgEnum('exception_command', ['note', 'reviewed', 'reopened'])

// The device's key per write: a resend answers with the follow-up as it is, applying nothing again.
export const exceptionCommands = pgTable(
  'exception_commands',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    followUpId: uuid()
      .notNull()
      .references(() => exceptionFollowUps.id, { onDelete: 'restrict' }),
    kind: exceptionCommandEnum().notNull(),
    idempotencyKey: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('exception_commands_organization_id_idempotency_key_unique').on(
      t.organizationId,
      t.idempotencyKey,
    ),
    index().on(t.followUpId),
  ],
)
