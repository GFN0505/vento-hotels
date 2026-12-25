// Ask Vento (Stage 6 brick 1c, spec: docs/specs/stage-6-ask-vento.md): one row per question a person
// asked, with the answer, its links, the tools used, the model, tokens and how it ended. Shown only
// to the person who asked; counted for their daily limit. Questions group into conversations of up
// to 10 (brick 1d, stage-6-ask-vento-follow-ups.md).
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
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { properties } from './tenancy.ts'

// `pending`: the slot is reserved for the daily limit while the model answers; every other outcome
// replaces it when the question ends.
export const askVentoOutcomeEnum = pgEnum('ask_vento_outcome', [
  'pending',
  'answered',
  'cant_answer',
  'refused',
  'timeout',
  'error',
])

export const askVentoQuestions = pgTable(
  'ask_vento_questions',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    memberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    // The conversation: its first question's id (on that first row, its own id).
    conversationId: uuid().notNull(),
    // The hotel in the hotel switch when asked; null for All hotels.
    propertyId: uuid(),
    question: text().notNull(),
    answer: text().notNull(),
    // [{ label, to, search, propertyId }] built from the tools' results, never from the model.
    links: jsonb().notNull().default(sql`'[]'::jsonb`),
    // Up to two suggestions the model wrote under the figures (brick 1e); none before it.
    suggestions: text().array().notNull().default(sql`'{}'`),
    // Tool names in call order (their figures are not kept).
    tools: text().array().notNull().default(sql`'{}'`),
    model: text().notNull(),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    outcome: askVentoOutcomeEnum().notNull(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'ask_vento_questions_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    index('ask_vento_questions_member_index').on(t.organizationId, t.memberId, t.createdAt),
    index('ask_vento_questions_conversation_index').on(
      t.organizationId,
      t.memberId,
      t.conversationId,
      t.createdAt,
    ),
    index().on(t.memberId),
    index().on(t.propertyId),
    // The Vento admin's usage page: one group over a period, and every group over a period.
    index('ask_vento_questions_usage_index').on(t.organizationId, t.createdAt),
    index('ask_vento_questions_created_at_index').on(t.createdAt),
    check('ask_vento_questions_question', sql`char_length(${t.question}) between 1 and 300`),
  ],
)
