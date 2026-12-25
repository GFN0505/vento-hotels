// Guest inbox (Stage 4 brick 6, spec: docs/specs/stage-4-whatsapp-inbox.md): one conversation per
// guest number per hotel and channel, its messages both ways, and each hotel's quick replies. Brick
// 7 adds Instagram: its conversations are keyed by the guest's Instagram-scoped id instead. A
// conversation and its messages are deleted outright 12 months after its last message, or at once
// by Delete chat (NDPA); only the audit event stays.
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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { guests, reservations } from './reservations.ts'
import { properties } from './tenancy.ts'

export const conversationChannelEnum = pgEnum('conversation_channel', ['whatsapp', 'instagram'])
export const chatDirectionEnum = pgEnum('chat_direction', ['in', 'out', 'system'])
export const chatMessageKindEnum = pgEnum('chat_message_kind', [
  'text',
  'template',
  'media',
  'system',
])
export const chatMessageStatusEnum = pgEnum('chat_message_status', [
  'received',
  'sending',
  'sent',
  'delivered',
  'read',
  'failed',
])

// Brick 8: why the booking assistant handed a chat to the team (HANDOVER_REASONS in @vento/shared).
export const handoverReasonEnum = pgEnum('assistant_handover_reason', [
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
  'no_reply',
])

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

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

export const conversations = pgTable(
  'conversations',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    channel: conversationChannelEnum().notNull().default('whatsapp'),
    // WhatsApp: E.164, normalised: the key with the hotel. A guest who changes number starts a new
    // one. Null on Instagram, which gives no number.
    guestPhone: text(),
    // The name the guest set on WhatsApp (Meta's contacts.profile.name), as last seen.
    whatsappName: text(),
    // Instagram (brick 7): the guest's Instagram-scoped id (IGSID), the key with the hotel; their
    // name and @username from Meta's profile call when the chat opened (null if it failed).
    instagramId: text(),
    instagramName: text(),
    instagramUsername: text(),
    // The group's guest profile when exactly one profile's phone matched, or the guest booked from
    // the chat; null is "New guest".
    guestId: uuid(),
    // Who is handling it; null is Unassigned. A handler who loses the hotel reads as Unassigned.
    handlerMemberId: uuid().references(() => members.id, { onDelete: 'set null' }),
    lastMessageAt: timestamptz().notNull(),
    // The guest's last message: free text is allowed for 24 hours after it.
    lastInboundAt: timestamptz(),
    lastPreview: text().notNull().default(''),
    lastDirection: chatDirectionEnum().notNull().default('in'),
    // Inbound messages since anyone at the hotel last opened it.
    unread: integer().notNull().default(0),
    lastOpenedAt: timestamptz(),
    // Brick 8: the booking assistant handed this chat to the team (when, and why); it stays silent
    // until someone clicks Let the assistant answer, which clears both.
    assistantHandedOverAt: timestamptz(),
    assistantReasons: handoverReasonEnum().array(),
    // When someone last gave the chat back to the assistant: the no-answer check counts from here.
    assistantGivenBackAt: timestamptz(),
    // Brick 8: the chat's reference in the assistant's booking links, made on the first link; a
    // booking from it lands in this chat. Random, never the id; gone with the chat.
    siteRef: text(),
    ...timestamps,
  },
  (t) => [
    inHotel('conversations_property_fk', t),
    uniqueIndex('conversations_site_ref_unique').on(t.siteRef).where(sql`${t.siteRef} is not null`),
    foreignKey({
      name: 'conversations_guest_fk',
      columns: [t.organizationId, t.guestId],
      foreignColumns: [guests.organizationId, guests.id],
    }).onDelete('restrict'),
    uniqueIndex('conversations_hotel_phone_unique').on(t.propertyId, t.channel, t.guestPhone),
    uniqueIndex('conversations_hotel_instagram_unique')
      .on(t.propertyId, t.channel, t.instagramId)
      .where(sql`${t.instagramId} is not null`),
    index('conversations_list_index').on(t.organizationId, t.propertyId, t.lastMessageAt),
    index().on(t.handlerMemberId),
    index('conversations_retention_index').on(t.lastMessageAt),
    // The minute's check for unanswered guests (assistant/no-reply.ts): only chats waiting on us.
    index('conversations_waiting_idx')
      .on(t.lastInboundAt)
      .where(
        sql`${t.handlerMemberId} is null and ${t.assistantHandedOverAt} is null and ${t.lastDirection} = 'in'`,
      ),
    check('conversations_phone_e164', sql`${t.guestPhone} ~ '^\\+[1-9][0-9]{7,14}$'`),
    // Each channel's own key, and only it (compared as text: the enum value is new in this
    // migration's transaction).
    check(
      'conversations_channel_key',
      sql`(${t.channel}::text = 'whatsapp' and ${t.guestPhone} is not null and ${t.instagramId} is null) or (${t.channel}::text = 'instagram' and ${t.instagramId} is not null and ${t.guestPhone} is null)`,
    ),
    check('conversations_unread', sql`${t.unread} >= 0`),
  ],
)

export const conversationMessages = pgTable(
  'conversation_messages',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    conversationId: uuid()
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    // The conversation's channel: Meta's ids are unique per channel, not across them.
    channel: conversationChannelEnum().notNull().default('whatsapp'),
    direction: chatDirectionEnum().notNull(),
    kind: chatMessageKindEnum().notNull(),
    // As sent or received; a media message's line ("Sent a photo · open WhatsApp to see it").
    body: text().notNull(),
    status: chatMessageStatusEnum().notNull(),
    // Failed: why, in words.
    reason: text(),
    // Meta's id ("wamid…"): an inbound replay is a no-op, and statuses find outbound rows by it.
    providerMessageId: text(),
    // The composer's key for a staff message: a double click or retry sends once.
    idempotencyKey: uuid(),
    sentByMemberId: uuid().references(() => members.id, { onDelete: 'set null' }),
    sentByName: text(),
    // Brick 8: written by the booking assistant (sentByName is "Assistant").
    byAssistant: boolean().notNull().default(false),
    // A system line for a booking made from the chat.
    reservationId: uuid().references(() => reservations.id, { onDelete: 'set null' }),
    // When it happened: Meta's timestamp for the guest's, our clock for ours.
    at: timestamptz().notNull().defaultNow(),
    sentAt: timestamptz(),
    deliveredAt: timestamptz(),
    readAt: timestamptz(),
    failedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    inHotel('conversation_messages_property_fk', t),
    uniqueIndex('conversation_messages_provider_id_unique')
      .on(t.propertyId, t.channel, t.providerMessageId)
      .where(sql`${t.providerMessageId} is not null`),
    uniqueIndex('conversation_messages_key_unique')
      .on(t.organizationId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('conversation_messages_provider_lookup').on(t.providerMessageId),
    index().on(t.conversationId, t.at),
    check('conversation_messages_body', sql`char_length(${t.body}) <= 4096`),
  ],
)

export const quickReplies = pgTable(
  'quick_replies',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    title: text().notNull(),
    text: text().notNull(),
    // Stage 6: 'details_list' marks the hotel's one details list, kept apart from the 30 quick
    // replies; null for an ordinary quick reply.
    purpose: text(),
    ...timestamps,
  },
  (t) => [
    inHotel('quick_replies_property_fk', t),
    check('quick_replies_purpose', sql`${t.purpose} is null or ${t.purpose} = 'details_list'`),
    uniqueIndex('quick_replies_one_details_list')
      .on(t.propertyId)
      .where(sql`${t.purpose} = 'details_list'`),
    index().on(t.organizationId, t.propertyId),
    check(
      'quick_replies_lengths',
      sql`char_length(${t.title}) between 1 and 60 and char_length(${t.text}) between 1 and 1000`,
    ),
  ],
)

// Meta's ids of the guest's messages in a deleted chat (Delete chat), ids only: no text, no number.
// Meta can deliver a webhook again days later; a replay of one of these is dropped, so a deleted
// chat never comes back. Kept as long as the chats themselves (12 months), then cleared by the
// retention job.
export const deletedChatMessages = pgTable(
  'deleted_chat_messages',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    channel: conversationChannelEnum().notNull().default('whatsapp'),
    providerMessageId: text().notNull(),
    ...timestamps,
  },
  (t) => [
    inHotel('deleted_chat_messages_property_fk', t),
    uniqueIndex('deleted_chat_messages_unique').on(t.propertyId, t.channel, t.providerMessageId),
    index().on(t.createdAt),
  ],
)
