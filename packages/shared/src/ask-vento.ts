// Ask Vento (specs: docs/specs/stage-6-ask-vento.md and stage-6-ask-vento-follow-ups.md, decision
// 0045): the owner or GM asks about their hotels in plain words and gets a short answer from
// Vento's own figures, with follow-ups in a conversation and, since brick 1e
// (stage-6-ask-vento-whole-hotel.md), the whole hotel and up to two suggestions. Its rules, its fixed replies and the
// shapes the API and the web share. The daily limit's default lives here; each group's limit is
// configuration (group_settings.ask_vento_daily_questions).
import { z } from 'zod'
import { idSchema } from './ids.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'

export const ASK_VENTO_RULES = {
  maxQuestionLength: 300,
  // The whole answer, every tool round included.
  timeoutMs: 45_000,
  maxRounds: 6,
  maxLinks: 3,
  recent: 20,
  // Questions in one conversation; the next starts a new one.
  perConversation: 10,
} as const

export const ASK_VENTO_DAILY_QUESTIONS_DEFAULT = 40
export const ASK_VENTO_DAILY_QUESTIONS_MIN = 1
export const ASK_VENTO_DAILY_QUESTIONS_MAX = 500

export const ASK_VENTO_SAMPLES = [
  'How did we do yesterday?',
  'Discounts this month by person',
  'Who owes us money?',
] as const

export const ASK_VENTO_CANT_ANSWER =
  "I can't answer that from Vento yet. I can tell you about rooms, revenue and bookings, deposits and no-shows, the booking site and channels, guest chats waiting, housekeeping, lost and found and maintenance, the restaurant, bar and minibar, stores, money, profit, tax and night audit, companies and travel agents, room checks, power and diesel, staff, approvals, the day's exceptions, who changed a booking or bill, and how to do things in Vento."
// A "How do I…?" with no help article this person may use (brick 1f): never made-up steps.
export const ASK_VENTO_NO_HELP = "Vento's help doesn't cover that yet, so I won't guess the steps."
export const ASK_VENTO_NO_ACCESS = "You don't have access to that hotel."
export const ASK_VENTO_UNAVAILABLE = "Vento couldn't answer just now. Try again."
export const ASK_VENTO_OFFLINE = 'Ask Vento needs the internet.'
// Suggestions under an answer (brick 1e): at most two, each a sentence or two.
export const ASK_VENTO_MAX_SUGGESTIONS = 2
export const ASK_VENTO_SUGGESTION_NOTE = 'A suggestion from Vento — check before acting.'
export const ASK_VENTO_STARTING_FRESH = "That's 10 questions on this. Starting fresh."
export const ASK_VENTO_OLD_CONVERSATION =
  'That conversation is from an earlier day. Ask a new question.'
export const askVentoLimitReached = (limit: number) =>
  `You've asked ${limit} question${limit === 1 ? '' : 's'} today. Ask again tomorrow.`

// How a question ended: an answer, the "can't answer" reply, or the plain message after a refusal,
// a cut-off reply, too many rounds (refused), the 45 seconds (timeout) or a model error.
export const ASK_VENTO_OUTCOMES = [
  'answered',
  'cant_answer',
  'refused',
  'timeout',
  'error',
] as const
export type AskVentoOutcome = (typeof ASK_VENTO_OUTCOMES)[number]

// The pages an answer can link to. A link names the hotel to show (null: All hotels; absent: the
// switch stays as it is).
export const ASK_VENTO_PAGES = [
  '/analytics',
  '/leakage',
  '/corporate',
  '/front-desk',
  '/reservations',
  '/rates/calendar',
  '/housekeeping',
  '/maintenance',
  '/pos',
  '/stores',
  '/stores/requisitions',
  '/stores/orders',
  '/reports',
  '/finance/bills',
  '/cash/matching',
  '/night-audit',
  '/attendance',
  '/leave',
  '/employees/payroll',
  '/approvals',
  '/finance',
  '/finance/tax',
  '/guests/agents',
  '/maintenance/power',
  // Help articles' pages and the modules a person can open (Ask Vento's help, brick 1f).
  '/tape-chart',
  '/cash',
  '/cash/deposits',
  '/cash/close-other',
  '/guests',
  '/inbox',
  '/rates',
  '/rates/rooms',
  '/rates/assistant',
  '/my-rooms',
  '/inspections',
  '/room-checks',
  '/lost-and-found',
  '/restaurant',
  '/restaurant/outlets',
  '/employees',
  '/roster',
  '/ask',
  '/finance/accounting',
  '/finance/bank',
  '/settings/hotels',
  '/settings/companies',
  '/settings/members',
  '/settings/devices',
  '/settings/taxes',
  '/settings/payments',
  '/settings/import',
  '/settings/permissions',
  // Brick 1g: the channel sync and the booking site.
  '/rates/channels',
  '/rates/booking-site',
] as const
export type AskVentoPage = (typeof ASK_VENTO_PAGES)[number]

export const askVentoLinkSchema = z.object({
  label: z.string(),
  to: z.enum(ASK_VENTO_PAGES),
  search: z.record(z.string(), z.string()),
  // Absent on a group page (Settings, guests): the hotel switch stays as it is.
  propertyId: idSchema.nullable().optional(),
})
export type AskVentoLink = z.infer<typeof askVentoLinkSchema>

export const askVentoInputSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Type a question.')
    .max(ASK_VENTO_RULES.maxQuestionLength, 'Keep the question to 300 characters.'),
  // The hotel in the hotel switch; null for All hotels. A follow-up keeps its conversation's.
  propertyId: idSchema.nullable(),
  // A follow-up: the conversation it continues (today's, the asker's own). Absent: a new one.
  conversationId: idSchema.nullable().optional(),
})
export type AskVentoInput = z.infer<typeof askVentoInputSchema>

export const askVentoAnswerSchema = z.object({
  id: idSchema,
  // The first question's id; the same on every follow-up.
  conversationId: idSchema,
  question: z.string(),
  answer: z.string(),
  links: z.array(askVentoLinkSchema),
  // Advice under the figures, never figures of its own (brick 1e); empty before it.
  suggestions: z.array(z.string()),
  outcome: z.enum(ASK_VENTO_OUTCOMES),
  propertyId: idSchema.nullable(),
  askedAt: z.string(),
})
export type AskVentoAnswer = z.infer<typeof askVentoAnswerSchema>

// What ask returns: the answer, and whether a full conversation made it start a new one.
export const askVentoAskedSchema = askVentoAnswerSchema.extend({ startedFresh: z.boolean() })
export type AskVentoAsked = z.infer<typeof askVentoAskedSchema>

export const askVentoConversationInputSchema = z.object({ conversationId: idSchema })
export type AskVentoConversationInput = z.infer<typeof askVentoConversationInputSchema>

// One conversation, oldest question first. Only one started today can take a follow-up.
export const askVentoConversationSchema = z.object({
  conversationId: idSchema,
  propertyId: idSchema.nullable(),
  canContinue: z.boolean(),
  questions: z.array(askVentoAnswerSchema),
})
export type AskVentoConversation = z.infer<typeof askVentoConversationSchema>

// A conversation in Recent questions: its first question, how many, and when last asked.
export const askVentoRecentItemSchema = z.object({
  conversationId: idSchema,
  question: z.string(),
  questions: z.number().int(),
  propertyId: idSchema.nullable(),
  askedAt: z.string(),
  canContinue: z.boolean(),
})
export type AskVentoRecentItem = z.infer<typeof askVentoRecentItemSchema>

export const askVentoRecentInputSchema = pageQuerySchema.extend({
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(ASK_VENTO_RULES.recent)
    .default(ASK_VENTO_RULES.recent),
})
export type AskVentoRecentInput = z.input<typeof askVentoRecentInputSchema>

export const askVentoRecentSchema = pageSchema(askVentoRecentItemSchema)
export type AskVentoRecent = z.infer<typeof askVentoRecentSchema>
