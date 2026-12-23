// Ask Vento (spec: docs/specs/stage-6-ask-vento.md, decision 0045): the owner or GM asks about their
// hotels in plain words and gets a short answer from Vento's own figures. Its rules, its fixed
// replies and the shapes the API and the web share. The daily limit's default lives here; each
// group's limit is configuration (group_settings.ask_vento_daily_questions).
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
  "I can't answer that from Vento yet. I can tell you about room figures, revenue, bookings ahead, discounts and voids, money companies owe, and today at a hotel."
export const ASK_VENTO_NO_ACCESS = "You don't have access to that hotel."
export const ASK_VENTO_UNAVAILABLE = "Vento couldn't answer just now. Try again."
export const ASK_VENTO_OFFLINE = 'Ask Vento needs the internet.'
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

// The pages an answer can link to. A link names the hotel to show (null: All hotels).
export const ASK_VENTO_PAGES = ['/analytics', '/leakage', '/corporate', '/front-desk'] as const
export type AskVentoPage = (typeof ASK_VENTO_PAGES)[number]

export const askVentoLinkSchema = z.object({
  label: z.string(),
  to: z.enum(ASK_VENTO_PAGES),
  search: z.record(z.string(), z.string()),
  propertyId: idSchema.nullable(),
})
export type AskVentoLink = z.infer<typeof askVentoLinkSchema>

export const askVentoInputSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Type a question.')
    .max(ASK_VENTO_RULES.maxQuestionLength, 'Keep the question to 300 characters.'),
  // The hotel in the hotel switch; null for All hotels.
  propertyId: idSchema.nullable(),
})
export type AskVentoInput = z.infer<typeof askVentoInputSchema>

export const askVentoAnswerSchema = z.object({
  id: idSchema,
  question: z.string(),
  answer: z.string(),
  links: z.array(askVentoLinkSchema),
  outcome: z.enum(ASK_VENTO_OUTCOMES),
  propertyId: idSchema.nullable(),
  askedAt: z.string(),
})
export type AskVentoAnswer = z.infer<typeof askVentoAnswerSchema>

export const askVentoRecentInputSchema = pageQuerySchema.extend({
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(ASK_VENTO_RULES.recent)
    .default(ASK_VENTO_RULES.recent),
})
export type AskVentoRecentInput = z.input<typeof askVentoRecentInputSchema>

export const askVentoRecentSchema = pageSchema(askVentoAnswerSchema)
export type AskVentoRecent = z.infer<typeof askVentoRecentSchema>
