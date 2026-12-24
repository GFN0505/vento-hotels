// Booking assistant (Stage 4 brick 8, spec: docs/specs/stage-4-booking-assistant.md): each hotel's
// switch, "What guests should know" and daily limit; and one record per turn the assistant took in
// a chat (tools called with inputs and outputs, tokens, model, latency, outcome). Turn records go
// with their conversation (Delete chat, and the inbox's 12-month retention) by cascade.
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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { calendarDate, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { conversationMessages, conversations, handoverReasonEnum } from './inbox.ts'
import { properties } from './tenancy.ts'

export const assistantOutcomeEnum = pgEnum('assistant_outcome', [
  'answered',
  'handed_over',
  'blocked_price',
  'error',
])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const inHotel = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')

export const assistantSettings = pgTable(
  'assistant_settings',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    on: boolean().notNull().default(false),
    whatToKnow: text().notNull().default(''),
    dailyCap: integer().notNull().default(300),
    // D50: minutes a guest's message may wait with no answer before the chat goes to the team.
    handOverAfterMinutes: integer().notNull().default(10),
    updatedByMemberId: uuid().references(() => members.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    inHotel('assistant_settings_property_fk', t),
    uniqueIndex('assistant_settings_property_unique').on(t.propertyId),
    index().on(t.organizationId),
    index().on(t.updatedByMemberId),
    check('assistant_settings_text', sql`char_length(${t.whatToKnow}) <= 4000`),
    check('assistant_settings_cap', sql`${t.dailyCap} between 1 and 5000`),
    check('assistant_settings_hand_over', sql`${t.handOverAfterMinutes} between 1 and 120`),
  ],
)

export const assistantTurns = pgTable(
  'assistant_turns',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    conversationId: uuid()
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    // The guest's message it answered: one turn per message (a duplicate job does nothing).
    inboundMessageId: uuid()
      .notNull()
      .references(() => conversationMessages.id, { onDelete: 'cascade' }),
    // What it sent, if anything; counts towards the daily limit.
    replyMessageId: uuid().references(() => conversationMessages.id, { onDelete: 'set null' }),
    // The hotel's business date when it answered: the daily limit counts by it.
    businessDate: calendarDate().notNull(),
    outcome: assistantOutcomeEnum().notNull(),
    reasons: handoverReasonEnum().array().notNull().default(sql`'{}'`),
    // [{ name, input, output }] in call order: dates, guests, room types and quotes, never the
    // guest's number or profile.
    tools: jsonb().notNull().default(sql`'[]'::jsonb`),
    model: text().notNull(),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    latencyMs: integer().notNull().default(0),
    // An error's kind for the log ("timeout", "rate_limited", "refusal"), never its message.
    error: text(),
    ...timestamps,
  },
  (t) => [
    inHotel('assistant_turns_property_fk', t),
    uniqueIndex('assistant_turns_inbound_unique').on(t.inboundMessageId),
    index('assistant_turns_recent_index').on(t.organizationId, t.propertyId, t.createdAt),
    index('assistant_turns_cap_index').on(t.propertyId, t.businessDate),
    index().on(t.conversationId),
    index().on(t.replyMessageId),
  ],
)
