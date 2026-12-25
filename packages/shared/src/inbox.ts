// Guest inbox (Stage 4 brick 6, spec: docs/specs/stage-4-whatsapp-inbox.md): every WhatsApp chat
// with a hotel in one inbox, one conversation per guest number per hotel, answered by the team with
// quick replies, a handler, unread counts and a booking started from the chat. Free text only inside
// WhatsApp's 24-hour window; after it, the hotel's one approved follow-up template. Brick 7
// (stage-4-instagram-inbox.md): Instagram DMs in the same inbox, one conversation per guest's
// Instagram-scoped id per hotel; free text for 24 hours, then Meta's HUMAN_AGENT tag up to 7 days,
// then closed (Instagram has no template).
import { z } from 'zod'
import { HANDOVER_REASONS } from './assistant.ts'
import { idSchema } from './ids.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'

export const CONVERSATION_CHANNELS = ['whatsapp', 'instagram'] as const
export type ConversationChannel = (typeof CONVERSATION_CHANNELS)[number]
export const CONVERSATION_CHANNEL_LABELS: Record<ConversationChannel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
}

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
  // Send a demo message's own words (WhatsApp and Instagram both take this many).
  demoTextMax: 500,
  // The list and the open chat are read again this often while the page is open (no sockets).
  pollMs: 15_000,
  // The newest messages shown in a chat.
  messagesShown: 200,
  // Instagram: after the 24 hours, a person may still reply with Meta's HUMAN_AGENT tag this long
  // after the guest's last message; then nothing can be sent until the guest writes again.
  instagramHumanAgentDays: 7,
  // Instagram's limit for a text message, in UTF-8 bytes (Meta: "UTF-8, less than 1000 bytes"), so
  // an emoji or a "₦" counts for more than one.
  instagramMessageMax: 1000,
  // Stage 6 (book from a chat): a payment link sent with a booking waits this long; the server
  // checks it every 2 minutes for its first half hour, then every 15 (the webhook is first anyway).
  payLinkHours: 24,
  payLinkFastCheckMinutes: 30,
  payLinkSlowCheckMinutes: 15,
} as const

const utf8 = new TextEncoder()
// A text's size as Meta measures Instagram's limit.
export const utf8Bytes = (text: string): number => utf8.encode(text).length

// Where a chat's composer stands: free text, a reply from a person with Meta's HUMAN_AGENT tag
// (Instagram, 24 hours to 7 days), only the follow-up template (WhatsApp after 24 hours), or
// nothing (Instagram after 7 days, or no message from the guest yet).
export const CHAT_WINDOWS = ['open', 'human_agent', 'template', 'closed'] as const
export type ChatWindow = (typeof CHAT_WINDOWS)[number]

const HOUR_MS = 60 * 60 * 1000

export function chatWindow(
  channel: ConversationChannel,
  lastInboundAt: Date | null,
  now: Date,
): ChatWindow {
  if (!lastInboundAt) return channel === 'whatsapp' ? 'template' : 'closed'
  const age = now.getTime() - lastInboundAt.getTime()
  if (age < INBOX_RULES.windowHours * HOUR_MS) return 'open'
  if (channel === 'whatsapp') return 'template'
  return age < INBOX_RULES.instagramHumanAgentDays * 24 * HOUR_MS ? 'human_agent' : 'closed'
}

// When the current window ends: free text's 24 hours, or Instagram's 7 days for a person's reply.
export function chatWindowEnds(
  channel: ConversationChannel,
  lastInboundAt: Date | null,
  now: Date,
): Date | null {
  if (!lastInboundAt) return null
  const window = chatWindow(channel, lastInboundAt, now)
  const hours =
    window === 'human_agent' || (window === 'closed' && channel === 'instagram')
      ? INBOX_RULES.instagramHumanAgentDays * 24
      : INBOX_RULES.windowHours
  return new Date(lastInboundAt.getTime() + hours * HOUR_MS)
}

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
// Instagram's own kinds: a story reply or mention, a shared post or reel.
const INSTAGRAM_WORDS: Record<string, string> = {
  story_mention: 'Mentioned you in their story',
  share: 'Shared a post',
  ig_reel: 'Shared a reel',
  reel: 'Shared a reel',
  file: 'Sent a file',
}

export function mediaLine(
  type: string | undefined,
  channel: ConversationChannel = 'whatsapp',
): string {
  const words =
    MEDIA_WORDS[type ?? ''] ?? INSTAGRAM_WORDS[type ?? ''] ?? 'Sent a message Vento can’t show'
  return `${words} · open ${CONVERSATION_CHANNEL_LABELS[channel]} to see it`
}

// A guest who unsends an Instagram message: its text goes, this line stays.
export const UNSENT_LINE = 'Unsent a message'
// The name a chat shows when Instagram didn't give the guest's profile.
export const INSTAGRAM_GUEST = 'Instagram guest'
// A message the hotel sent from the Instagram app rather than from Vento.
export const SENT_FROM_INSTAGRAM = 'Sent from Instagram'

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

// Stage 6 (book from a chat, spec: docs/specs/stage-6-book-from-chat.md): the hotel's one details
// list, sent with one click to a guest who wants to book without a link. Every version must keep
// the safety sentence: card and ID numbers never belong in a chat (NDPA; the ID photo is taken at
// check-in).
export const CHAT_SAFETY_LINE = "Please don't send card or ID numbers here."
export const DEFAULT_DETAILS_LIST = `Thank you, {guest_first_name}. To book you at {hotel_name}, please send:
- Your full name
- Arrival and departure dates
- Number of adults and children
- The room type you prefer
- Your email (optional)

${CHAT_SAFETY_LINE}`

export const hasSafetyLine = (text: string) => text.includes(CHAT_SAFETY_LINE)

// What a booking sent back into the chat asks the guest to pay through the Paystack link.
export const CHAT_PAY_ASKS = ['deposit', 'full', 'none'] as const
export type ChatPayAsk = (typeof CHAT_PAY_ASKS)[number]
export const CHAT_PAY_ASK_LABELS: Record<ChatPayAsk, string> = {
  deposit: 'Deposit link',
  full: 'Full amount link',
  none: 'Confirmation only',
}

// --- Inputs ------------------------------------------------------------------------------------

export const inboxListInputSchema = pageQuerySchema.extend({
  // One hotel, or (unset) every hotel the person may answer.
  propertyId: idSchema.optional(),
  filter: z.enum(INBOX_FILTERS).default('all'),
  // One channel, or (unset) both.
  channel: z.enum(CONVERSATION_CHANNELS).optional(),
  // A guest's name, their Instagram @username, or the last digits of their number.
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

export const saveDetailsListSchema = z
  .object({
    propertyId: idSchema,
    // Unset: back to Vento's text.
    text: z
      .string()
      .trim()
      .min(1, 'Write the list')
      .max(
        INBOX_RULES.quickReplyMax,
        `Use ${INBOX_RULES.quickReplyMax.toLocaleString('en-GB')} characters or fewer`,
      )
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.text === undefined) return
    if (!hasSafetyLine(value.text)) {
      ctx.addIssue({
        code: 'custom',
        path: ['text'],
        message: `Keep the line "${CHAT_SAFETY_LINE}"`,
      })
    }
    const unknown = quickReplyUnknownPlaceholders(value.text)
    if (unknown.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['text'],
        message: `Only {guest_first_name} and {hotel_name} can be filled in. Remove {${unknown[0]}}.`,
      })
    }
  })
export type SaveDetailsListInput = z.input<typeof saveDetailsListSchema>

export const sendDetailsListSchema = z.object({
  conversationId: idSchema,
  idempotencyKey: z.uuidv7(),
})
export type SendDetailsListInput = z.input<typeof sendDetailsListSchema>

// After a booking from the chat: the confirmation, the payment link and the transfer details, as one
// message in the chat.
export const sendBookingSchema = z.object({
  conversationId: idSchema,
  reservationId: idSchema,
  ask: z.enum(CHAT_PAY_ASKS),
  idempotencyKey: z.uuidv7(),
})
export type SendBookingInput = z.input<typeof sendBookingSchema>

// Demo: the guest pays the chat's waiting link through Demo Paystack (local and test servers).
export const demoChatPaySchema = z.object({ conversationId: idSchema })

// Send a demo message (local and test servers): a made-up guest on WhatsApp or Instagram.
export const demoMessageSchema = z.object({
  propertyId: idSchema,
  channel: z.enum(CONVERSATION_CHANNELS).default('whatsapp'),
  // What the guest writes; empty sends one of Vento's own questions.
  text: z.string().trim().max(INBOX_RULES.demoTextMax).optional(),
})
export type DemoMessageInput = z.input<typeof demoMessageSchema>

// --- Outputs -----------------------------------------------------------------------------------

const handlerSchema = z.object({ memberId: z.string(), name: z.string() }).nullable()

export const conversationRowSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  hotelName: z.string(),
  channel: z.enum(CONVERSATION_CHANNELS),
  // The profile's name, else the name the guest set on WhatsApp or Instagram, else their masked
  // number (WhatsApp) or "Instagram guest".
  guestName: z.string(),
  // "+234 803 ••• 4567" on WhatsApp; null on Instagram, which gives no number.
  maskedPhone: z.string().nullable(),
  // "tolu.travels" on Instagram (shown with an @).
  instagramUsername: z.string().nullable(),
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
  // WhatsApp or Instagram connected (or on Demo): chats can arrive.
  connected: z.boolean(),
  // Each channel on its own, for Send a demo message's choice.
  whatsapp: z.boolean(),
  instagram: z.boolean(),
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
  // Written by the booking assistant (brick 8): the chat marks it Assistant.
  assistant: z.boolean(),
  reservation: z.object({ id: idSchema, number: z.string() }).nullable(),
})
export type ChatMessage = z.infer<typeof chatMessageSchema>

export const conversationSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  hotelName: z.string(),
  channel: z.enum(CONVERSATION_CHANNELS),
  // The chat's number, masked (fix brief D45): replies go to it from the server, and a booking from
  // the chat takes it from the conversation. Null on Instagram, which gives no number.
  maskedPhone: z.string().nullable(),
  // The name the guest set on WhatsApp or Instagram, if any.
  whatsappName: z.string().nullable(),
  // Instagram: the guest's @username, without the @.
  instagramUsername: z.string().nullable(),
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
      nationality: z.string().nullable(),
      stays: z.number().int(),
      lastStay: z.string().nullable(),
      // Stage 4 brick 9: the blacklist's reason, a warning in the chat and its booking sheet.
      blacklistReason: z.string().nullable(),
    })
    .nullable(),
  handler: handlerSchema,
  window: z.object({
    // Free text, or (Instagram) a person's reply with the HUMAN_AGENT tag: a reply can be typed.
    open: z.boolean(),
    state: z.enum(CHAT_WINDOWS),
    // When the current window stops (24 hours, or 7 days on Instagram, after the guest's last
    // message).
    closesAt: z.string().nullable(),
  }),
  followUp: z.object({
    name: z.string(),
    status: z.enum(['not_set_up', 'pending', 'approved', 'rejected']),
  }),
  // The chat's channel still connected at the hotel: sending needs it.
  connected: z.boolean(),
  // Brick 8: the hotel's booking assistant. `on`: it's on at the hotel (and its module); `answering`:
  // it answers this chat's next message (no handler, not handed over); `handedOver`: it handed the
  // chat to the team and stays silent until someone lets it answer again.
  assistant: z.object({
    on: z.boolean(),
    answering: z.boolean(),
    handedOver: z.object({ reasons: z.array(z.enum(HANDOVER_REASONS)), at: z.string() }).nullable(),
  }),
  messages: z.array(chatMessageSchema),
  // Older messages not shown (more than INBOX_RULES.messagesShown).
  earlier: z.number().int(),
  canDelete: z.boolean(),
  canBook: z.boolean(),
  // Stage 6: the hotel's company has Paystack, so a booking sent back can carry a payment link.
  payLinks: z.boolean(),
  // A Demo Paystack link from this chat is waiting (local and test servers, where Demo Paystack is
  // allowed): Demo: guest pays the link pays it.
  demoPayLink: z.boolean(),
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
  // The hotel's details list: its own text, or Vento's (custom false).
  detailsList: z.object({ text: z.string(), custom: z.boolean() }),
})
export type QuickReplies = z.infer<typeof quickRepliesSchema>
