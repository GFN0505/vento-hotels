// AI booking assistant (Stage 4 brick 8, spec: docs/specs/stage-4-booking-assistant.md): answers a
// hotel's WhatsApp and Instagram chats in the inbox from the hotel's own setup and live
// availability, sends a booking-site link, and hands the chat to staff whenever it should. Off until
// the hotel's GM or owner turns it on (Rates & channels › Booking assistant); a daily limit per
// hotel; every answer logged per turn.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { idSchema } from './ids.ts'

export const ASSISTANT_RULES = {
  // Assistant messages per hotel per business date, unless the hotel sets another.
  dailyCapDefault: 300,
  dailyCapMax: 5000,
  // The hotel's "What guests should know" text.
  whatToKnowMax: 4000,
  // The model's own words in one reply (the opening line Vento adds isn't counted).
  replyMax: 600,
  // The newest messages of the conversation sent with each turn.
  historyMessages: 20,
  // Model calls per turn: a reply needs at most a quote, a link and the answer.
  maxRounds: 4,
  timeoutMs: 30_000,
  // A guest message with no answer after this many minutes is handed to the team (D50), unless the
  // hotel sets another; the most a hotel can set.
  handOverAfterDefault: 10,
  handOverAfterMax: 120,
  // Several quick messages from a guest get one answer this many seconds after the last.
  debounceSeconds: 5,
  // Recent answers on the settings page.
  recentShown: 50,
  // More rooms than this is a group: handed to the team (the booking site sells up to 4).
  maxRooms: 4,
  // Stay length the booking site takes.
  maxNights: 30,
} as const

// Why the assistant handed a chat to the team. The first seven are the model's own (its hand_over
// tool); the last three are Vento's: a message it can't read, a price that didn't match a quote,
// and a refusal, timeout or error.
export const HANDOVER_REASONS = [
  'discount',
  'complaint',
  'group',
  'unsure',
  'asked_for_person',
  'payment',
  'other',
  'not_text',
  'price_check',
  'error',
  // Vento's own check: a guest message waited past the hotel's time with no answer (D50).
  'no_reply',
] as const
export type HandoverReason = (typeof HANDOVER_REASONS)[number]
export const MODEL_HANDOVER_REASONS = [
  'discount',
  'complaint',
  'group',
  'unsure',
  'asked_for_person',
  'payment',
  'other',
] as const satisfies readonly HandoverReason[]

export const HANDOVER_REASON_WORDS: Record<HandoverReason, string> = {
  discount: 'discount',
  complaint: 'complaint',
  group: 'group',
  unsure: 'not sure',
  asked_for_person: 'asked for a person',
  payment: 'payment',
  other: 'other',
  not_text: 'not text',
  price_check: 'price not confirmed',
  error: 'couldn’t answer',
  no_reply: 'no answer in time',
}

// "discount and group", "discount, complaint and group".
export function handoverWords(reasons: readonly HandoverReason[]): string {
  const words = [...new Set(reasons)].map((reason) => HANDOVER_REASON_WORDS[reason])
  if (words.length <= 1) return words[0] ?? HANDOVER_REASON_WORDS.other
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

// The chat's system line when the assistant hands over.
export const handoverLine = (reasons: readonly HandoverReason[]) =>
  `Handed over by the assistant · ${handoverWords(reasons)}`

// What the guest reads, in the hotel's voice (ux-writing).
export const ASSISTANT_LINES = {
  opening: (hotelName: string) => `Hi, I'm ${hotelName}'s assistant. The team can read this chat.`,
  handover: "I'll get someone from the team to help with that.",
  failed: "I'll get someone from the team to help.",
  notText: "I can only read text here. I'll pass this to the team.",
} as const

// The chat's sender name for the assistant's messages.
export const ASSISTANT_NAME = 'Assistant'

// What one turn came to: an answer, a hand-over (the model's or Vento's), a reply held back because
// a price didn't match a quote, or a refusal, timeout or error.
export const ASSISTANT_OUTCOMES = ['answered', 'handed_over', 'blocked_price', 'error'] as const
export type AssistantOutcome = (typeof ASSISTANT_OUTCOMES)[number]
export const ASSISTANT_OUTCOME_LABELS: Record<AssistantOutcome, string> = {
  answered: 'Answered',
  handed_over: 'Handed over',
  blocked_price: 'Price blocked',
  error: 'Error',
}

// --- Inputs ------------------------------------------------------------------------------------

export const assistantHotelInputSchema = z.object({ propertyId: idSchema })
export type AssistantHotelInput = z.input<typeof assistantHotelInputSchema>

export const saveAssistantInputSchema = z.object({
  propertyId: idSchema,
  on: z.boolean(),
  whatToKnow: z
    .string()
    .trim()
    .max(
      ASSISTANT_RULES.whatToKnowMax,
      `Use ${ASSISTANT_RULES.whatToKnowMax.toLocaleString('en-GB')} characters or fewer`,
    ),
  dailyCap: z.coerce
    .number({ error: 'Enter a number of messages' })
    .int('Use a whole number')
    .min(1, 'Allow at least 1 message a day')
    .max(
      ASSISTANT_RULES.dailyCapMax,
      `Use ${ASSISTANT_RULES.dailyCapMax.toLocaleString('en-GB')} or fewer`,
    ),
  handOverAfterMinutes: z.coerce
    .number({ error: 'Enter a number of minutes' })
    .int('Use whole minutes')
    .min(1, 'Allow at least 1 minute')
    .max(ASSISTANT_RULES.handOverAfterMax, `Use ${ASSISTANT_RULES.handOverAfterMax} or fewer`)
    .default(ASSISTANT_RULES.handOverAfterDefault),
})
export type SaveAssistantInput = z.input<typeof saveAssistantInputSchema>

// --- Outputs -----------------------------------------------------------------------------------

export const ASSISTANT_AVAILABILITY = ['ready', 'not_on_server'] as const

export const assistantSettingsSchema = z.object({
  propertyId: idSchema,
  hotelName: z.string(),
  on: z.boolean(),
  whatToKnow: z.string(),
  dailyCap: z.number().int(),
  // Minutes a guest's message may wait for an answer before the chat goes to the team.
  handOverAfterMinutes: z.number().int(),
  // Whether this server can run the assistant at all (a key, or the mock on local servers).
  available: z.boolean(),
  // The booking site must be on: the assistant's links go there.
  siteOn: z.boolean(),
  // Assistant messages on the hotel's current business date.
  usedToday: z.number().int(),
  businessDate: calendarDateSchema,
})
export type AssistantSettings = z.infer<typeof assistantSettingsSchema>

export const assistantToolCallSchema = z.object({
  name: z.string(),
  input: z.unknown(),
  output: z.unknown(),
})

export const assistantTurnSchema = z.object({
  id: idSchema,
  at: z.string(),
  conversationId: idSchema,
  // The chat's channel (inbox.ts imports this file, so the list is written out here).
  channel: z.enum(['whatsapp', 'instagram']),
  guestName: z.string(),
  // The guest's message it answered, and what it sent (null when nothing was sent).
  question: z.string(),
  reply: z.string().nullable(),
  outcome: z.enum(ASSISTANT_OUTCOMES),
  reasons: z.array(z.enum(HANDOVER_REASONS)),
  tools: z.array(assistantToolCallSchema),
  model: z.string(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  latencyMs: z.number().int(),
})
export type AssistantTurn = z.infer<typeof assistantTurnSchema>

export const assistantRecentSchema = z.object({ items: z.array(assistantTurnSchema) })
export type AssistantRecent = z.infer<typeof assistantRecentSchema>

// The two sample chats on the settings page, read before turning it on (plan ⚑ 5). Prices are an
// example; the assistant quotes only from live availability.
export type SampleLine = { from: 'guest' | 'assistant' | 'system'; text: string }
export function sampleChats(hotelName: string): { title: string; lines: SampleLine[] }[] {
  return [
    {
      title: 'A question that ends in a booking link',
      lines: [
        {
          from: 'guest',
          text: 'Hi, do you have a room for 20–22 Dec? 2 adults. Is breakfast included?',
        },
        {
          from: 'assistant',
          text: `${ASSISTANT_LINES.opening(hotelName)} For 20–22 Dec (2 nights, 2 adults): Deluxe King with breakfast, ₦357,000, and Executive King with breakfast, ₦495,000, all taxes included. Book here and the dates are filled in: https://vento.example/book/…`,
        },
        { from: 'system', text: 'Booked VI-2612-0041' },
      ],
    },
    {
      title: 'A chat handed to the team',
      lines: [
        { from: 'guest', text: 'Can you do ₦60k instead? We’re 15 people for a wedding.' },
        {
          from: 'assistant',
          text: `${ASSISTANT_LINES.opening(hotelName)} ${ASSISTANT_LINES.handover}`,
        },
        { from: 'system', text: handoverLine(['discount', 'group']) },
      ],
    },
  ]
}
