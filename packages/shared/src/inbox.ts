// Guest inbox (Stage 4 brick 6, spec: docs/specs/stage-4-whatsapp-inbox.md): every WhatsApp chat
// with a hotel in one inbox, one conversation per guest number per hotel, answered by the team with
// quick replies, a handler, unread counts and a booking started from the chat. Free text only inside
// WhatsApp's 24-hour window; after it, the hotel's one approved follow-up template.
import { z } from 'zod'
import { idSchema } from './ids.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'

export const CONVERSATION_CHANNELS = ['whatsapp'] as const
export type ConversationChannel = (typeof CONVERSATION_CHANNELS)[number]

export const INBOX_FILTERS = ['all', 'unread', 'mine', 'unassigned'] as const
export type InboxFilter = (typeof INBOX_FILTERS)[number]
export const INBOX_FILTER_LABELS: Record<InboxFilter, string> = {
  all: 'All',
  unread: 'Unread',
  mine: 'Mine',
  unassigned: 'Unassigned',
}

// in: from the guest; out: from the hotel; system: a line Vento adds ("Booked VI-2612-0041").
export const CHAT_DIRECTIONS = ['in', 'out', 'system'] as const
export type ChatDirection = (typeof CHAT_DIRECTIONS)[number]
// text: words; template: the follow-up template; media: a photo, voice note or other kind we don't
// download (a line says so); system: Vento's own line.
export const CHAT_MESSAGE_KINDS = ['text', 'template', 'media', 'system'] as const
export type ChatMessageKind = (typeof CHAT_MESSAGE_KINDS)[number]
// received: the guest's; sending: written before the provider is called; then Meta's statuses.
export const CHAT_MESSAGE_STATUSES = [
  'received',
  'sending',
  'sent',
  'delivered',
  'read',
  'failed',
] as const
export type ChatMessageStatus = (typeof CHAT_MESSAGE_STATUSES)[number]
export const CHAT_STATUS_LABELS: Record<ChatMessageStatus, string> = {
  received: 'Received',
  sending: 'Sending',
  sent: 'Sent',
  delivered: 'Delivered',
  read: 'Read',
  failed: 'Failed',
}

export const INBOX_RULES = {
  // WhatsApp's customer service window: free text while the guest's last message is younger.
  windowHours: 24,
  // NDPA: a conversation and its messages go 12 months after its last message.
  retentionMonths: 12,
  quickRepliesPerHotel: 30,
  quickReplyMax: 1000,
  quickReplyTitleMax: 60,
  // Meta's limit for a text message.
  messageMax: 4096,
  // The list and the open chat are read again this often while the page is open (no sockets).
  pollMs: 15_000,
  // The newest messages shown in a chat.
  messagesShown: 200,
} as const

// The hotel's one follow-up template (name and language set on the WhatsApp channel card). Its body
// as Vento asks hotels to submit it to Meta; parameters {{1}} guest first name, {{2}} hotel name.
export const FOLLOW_UP_TEMPLATE = {
  name: 'vento_follow_up',
  language: 'en',
  text: 'Hello {guest_first_name}, this is {hotel_name} following up on your message. Reply here and we will be glad to help.',
} as const

export const QUICK_REPLY_PLACEHOLDERS = ['guest_first_name', 'hotel_name'] as const

// Fills a quick reply's placeholders; one without a value becomes an empty string.
export function fillQuickReply(
  text: string,
  values: { guest_first_name?: string | null; hotel_name?: string | null },
): string {
  return text.replace(/\{(guest_first_name|hotel_name)\}/g, (_, key: keyof typeof values) => {
    return values[key] ?? ''
  })
}

// Placeholders a text uses that a quick reply can't fill.
export function quickReplyUnknownPlaceholders(text: string): string[] {
  const allowed = new Set<string>(QUICK_REPLY_PLACEHOLDERS)
  return [...text.matchAll(/\{([a-z_]+)\}/g)]
    .map((m) => m[1] ?? '')
    .filter((name) => !allowed.has(name))
}

// What a message we don't download says in the chat ("Sent a photo · open WhatsApp to see it").
const MEDIA_WORDS: Record<string, string> = {
  image: 'Sent a photo',
  video: 'Sent a video',
  audio: 'Sent a voice note',
  voice: 'Sent a voice note',
  document: 'Sent a document',
  location: 'Sent a location',
  sticker: 'Sent a sticker',
  contacts: 'Sent a contact',
}
export function mediaLine(type: string | undefined): string {
  return `${MEDIA_WORDS[type ?? ''] ?? 'Sent a message Vento can’t show'} · open WhatsApp to see it`
}

// Seeded for every hotel that connects WhatsApp, in Kora's voice (ux-writing).
export const DEFAULT_QUICK_REPLIES: readonly { title: string; text: string }[] = [
  {
    title: 'Rooms and prices',
    text: 'Hello {guest_first_name}, thank you for writing to {hotel_name}. Which dates are you looking at, and for how many guests? I will check what we have and send you the rooms and prices, all taxes included.',
  },
  {
    title: 'Directions',
    text: 'Tell me where you are coming from and I will send you directions to {hotel_name} with a map pin. We can also arrange a car from the airport.',
  },
  {
    title: 'Check-in time',
    text: 'Check-in at {hotel_name} is from 2pm and check-out is at 12 noon. If you arrive early, we will keep your bags and get your room ready as soon as we can.',
  },
  {
    title: 'How to pay',
    text: 'You can pay by bank transfer or card. Once you confirm the room, I will send you the booking number and the account details. Please use the booking number as the transfer reference.',
  },
  {
    title: 'Booking confirmed',
    text: 'Thank you, {guest_first_name}. Your booking at {hotel_name} is confirmed. You will get the confirmation with your booking number on WhatsApp shortly.',
  },
]

// --- Inputs ------------------------------------------------------------------------------------

export const inboxListInputSchema = pageQuerySchema.extend({
  // One hotel, or (unset) every hotel the person may answer.
  propertyId: idSchema.optional(),
  filter: z.enum(INBOX_FILTERS).default('all'),
  // A guest's name, or the last digits of their number.
  search: z.string().trim().max(60).optional(),
})
export type InboxListInput = z.input<typeof inboxListInputSchema>

export const inboxHotelsInputSchema = z.object({ propertyId: idSchema.optional() })
export type InboxHotelsInput = z.input<typeof inboxHotelsInputSchema>

export const conversationIdSchema = z.object({ conversationId: idSchema })

const chatText = z
  .string()
  .trim()
  .min(1, 'Write a message first')
  .max(
    INBOX_RULES.messageMax,
    `Use ${INBOX_RULES.messageMax.toLocaleString('en-GB')} characters or fewer`,
  )

export const sendChatSchema = z.object({
  conversationId: idSchema,
  // Made by the composer when the text is first sent: a double click or a retry sends once.
  idempotencyKey: z.uuidv7(),
  text: chatText,
})
export type SendChatInput = z.input<typeof sendChatSchema>

export const sendFollowUpSchema = z.object({
  conversationId: idSchema,
  idempotencyKey: z.uuidv7(),
})
export type SendFollowUpInput = z.input<typeof sendFollowUpSchema>

export const retryChatSchema = z.object({ messageId: idSchema })

export const takeOverSchema = z.object({
  conversationId: idSchema,
  // Taking a chat someone else handles: the member it's taken from, as the confirm showed them.
  from: z.uuid().optional(),
})
export type TakeOverInput = z.input<typeof takeOverSchema>

export const assignChatSchema = z.object({ conversationId: idSchema, memberId: z.uuid() })
export type AssignChatInput = z.input<typeof assignChatSchema>

export const deleteChatSchema = z.object({
  conversationId: idSchema,
  reason: z
    .string()
    .trim()
    .min(3, 'Say why, in a few words')
    .max(300, 'Use 300 characters or fewer'),
})
export type DeleteChatInput = z.input<typeof deleteChatSchema>

export const quickRepliesInputSchema = z.object({ propertyId: idSchema })

export const saveQuickReplySchema = z
  .object({
    propertyId: idSchema,
    // Unset: a new quick reply.
    id: idSchema.optional(),
    title: z
      .string()
      .trim()
      .min(1, 'Give it a short title')
      .max(
        INBOX_RULES.quickReplyTitleMax,
        `Use ${INBOX_RULES.quickReplyTitleMax} characters or fewer`,
      ),
    text: z
      .string()
      .trim()
      .min(1, 'Write the reply')
      .max(
        INBOX_RULES.quickReplyMax,
        `Use ${INBOX_RULES.quickReplyMax.toLocaleString('en-GB')} characters or fewer`,
      ),
  })
  .superRefine((value, ctx) => {
    const unknown = quickReplyUnknownPlaceholders(value.text)
    if (unknown.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['text'],
        message: `Only {guest_first_name} and {hotel_name} can be filled in. Remove {${unknown[0]}}.`,
      })
    }
  })
export type SaveQuickReplyInput = z.input<typeof saveQuickReplySchema>

export const deleteQuickReplySchema = z.object({ id: idSchema })

// --- Outputs -----------------------------------------------------------------------------------

const handlerSchema = z.object({ memberId: z.string(), name: z.string() }).nullable()

export const conversationRowSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  hotelName: z.string(),
  // The profile's name, else the name the guest set on WhatsApp, else their masked number.
  guestName: z.string(),
  // "+234 803 ••• 4567"
  maskedPhone: z.string(),
  linked: z.boolean(),
  unread: z.number().int().min(0),
  handler: handlerSchema,
  lastMessageAt: z.string(),
  // The last message's first words, or "Sent a photo · …".
  lastPreview: z.string(),
  lastDirection: z.enum(CHAT_DIRECTIONS),
})
export type ConversationRow = z.infer<typeof conversationRowSchema>

export const inboxHotelSchema = z.object({
  id: idSchema,
  name: z.string(),
  // WhatsApp connected (or Demo WhatsApp): chats can arrive.
  connected: z.boolean(),
})
export type InboxHotel = z.infer<typeof inboxHotelSchema>

export const inboxListSchema = pageSchema(conversationRowSchema).extend({
  counts: z.object({
    unread: z.number().int(),
    mine: z.number().int(),
    unassigned: z.number().int(),
  }),
  hotels: z.array(inboxHotelSchema),
  // Set up guest messages: may connect WhatsApp, edit quick replies and delete chats.
  canSetUp: z.boolean(),
  // Send a demo message: local and test servers only.
  demoAllowed: z.boolean(),
})
export type InboxList = z.infer<typeof inboxListSchema>

export const inboxUnreadSchema = z.object({ unread: z.number().int().min(0) })

export const chatMessageSchema = z.object({
  id: idSchema,
  direction: z.enum(CHAT_DIRECTIONS),
  kind: z.enum(CHAT_MESSAGE_KINDS),
  text: z.string(),
  status: z.enum(CHAT_MESSAGE_STATUSES),
  // Failed: why, in words.
  reason: z.string().nullable(),
  at: z.string(),
  // Who sent it from the hotel; null for the guest's and system lines.
  by: z.string().nullable(),
  reservation: z.object({ id: idSchema, number: z.string() }).nullable(),
})
export type ChatMessage = z.infer<typeof chatMessageSchema>

export const conversationSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  hotelName: z.string(),
  // E.164: the person answering writes to it, and a booking from the chat fills it in.
  phone: z.string(),
  // The name the guest set on WhatsApp, if any.
  whatsappName: z.string().nullable(),
  guestName: z.string(),
  // The guest profile the number matched (one profile only), with masked contact details.
  guest: z
    .object({
      id: idSchema,
      title: z.string().nullable(),
      firstName: z.string(),
      lastName: z.string(),
      maskedPhone: z.string().nullable(),
      maskedEmail: z.string().nullable(),
      nationality: z.string(),
      stays: z.number().int(),
      lastStay: z.string().nullable(),
    })
    .nullable(),
  handler: handlerSchema,
  window: z.object({
    open: z.boolean(),
    // When free text stops (24 hours after the guest's last message).
    closesAt: z.string().nullable(),
  }),
  followUp: z.object({
    name: z.string(),
    status: z.enum(['not_set_up', 'pending', 'approved', 'rejected']),
  }),
  // WhatsApp still connected at the hotel: sending needs it.
  connected: z.boolean(),
  messages: z.array(chatMessageSchema),
  // Older messages not shown (more than INBOX_RULES.messagesShown).
  earlier: z.number().int(),
  canDelete: z.boolean(),
  canBook: z.boolean(),
})
export type Conversation = z.infer<typeof conversationSchema>

export const assigneeSchema = z.object({ memberId: z.string(), name: z.string(), role: z.string() })
export type Assignee = z.infer<typeof assigneeSchema>

export const quickReplySchema = z.object({ id: idSchema, title: z.string(), text: z.string() })
export type QuickReply = z.infer<typeof quickReplySchema>
export const quickRepliesSchema = z.object({
  items: z.array(quickReplySchema),
  max: z.number().int(),
  canEdit: z.boolean(),
})
export type QuickReplies = z.infer<typeof quickRepliesSchema>
