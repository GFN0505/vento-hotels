// A guest's message into the inbox (spec: "Main path · In"), inline in the signed webhooks, one small
// transaction per message: storeMessage serves both channels (brick 7's Instagram in instagram.ts);
// the rest of this file is WhatsApp's, from brick 3's webhook. The hotel is found by Meta's phone_number_id (never by
// anything else in the payload); the conversation by hotel × the guest's number (E.164); the message
// is stored once (hotel × Meta's id: a replay is a no-op). A new conversation is linked to a guest
// profile only when exactly one profile in the group has that number. Text is kept as sent; other
// kinds are a line saying what was sent (no media download); reactions are left out. A group with
// booking_engine off gets nothing stored. A late replay never brings a chat back: a message older
// than the retention window, or one from a deleted chat (its id kept without text), is dropped.
import { type ConversationChannel, INBOX_RULES, mediaLine } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversationMessages, conversations, deletedChatMessages } from '../db/schema/inbox.ts'
import { guests } from '../db/schema/reservations.ts'
import { normalPhone } from '../guest-messages/opt-out.ts'
import { loadFeatures } from '../tenancy/access.ts'
import { isSuspended } from '../tenancy/suspension.ts'

export type InboundMessage = {
  // Meta's message id ("wamid…").
  id: string
  // The guest's number, as Meta sends it (digits, no +).
  from: string
  // Unix seconds, as Meta sends it.
  timestamp?: string | undefined
  type?: string | undefined
  text?: string | undefined
  // The name the guest set on WhatsApp (contacts[].profile.name).
  name?: string | undefined
}

export type InboxHotel = { organizationId: string; propertyId: string }

type Db = Pick<Database, 'select' | 'transaction'>

const PREVIEW = 120

// The hotel whose WhatsApp number this is, once Meta confirmed the connection (a number typed in
// but never confirmed routes nothing); Demo WhatsApp numbers never come from Meta.
export async function hotelForNumber(db: Db, phoneNumberId: string): Promise<InboxHotel | null> {
  const [row] = await db
    .select({
      organizationId: guestMessageSettings.organizationId,
      propertyId: guestMessageSettings.propertyId,
    })
    .from(guestMessageSettings)
    .where(
      and(
        eq(guestMessageSettings.whatsappPhoneNumberId, phoneNumberId),
        eq(guestMessageSettings.whatsappStatus, 'connected'),
        eq(guestMessageSettings.whatsappDemo, false),
      ),
    )
  return row ?? null
}

// What the chat shows for a message: the text, or what kind of thing was sent.
export function bodyOf(message: InboundMessage): { kind: 'text' | 'media'; body: string } {
  const text = message.text?.trim()
  if (
    (message.type === undefined || message.type === 'text' || message.type === 'button') &&
    text
  ) {
    return { kind: 'text', body: text.slice(0, 4096) }
  }
  return { kind: 'media', body: mediaLine(message.type) }
}

// Meta's timestamp (Unix seconds on WhatsApp, milliseconds on Instagram), never in the future.
export function whenOf(timestamp: string | number | undefined, now: Date): Date {
  const value = Number(timestamp)
  if (!Number.isFinite(value) || value <= 0) return now
  // Seconds until the year 2286; anything larger is milliseconds.
  const at = new Date(value < 1e10 ? value * 1000 : value)
  // A clock ahead of ours never puts a message in the future.
  return at > now ? now : at
}

// Older than the chats Vento keeps (12 months): deleted already, or about to be.
export function pastRetention(at: Date, now: Date): boolean {
  const limit = new Date(now)
  limit.setMonth(limit.getMonth() - INBOX_RULES.retentionMonths)
  return at < limit
}

// A reaction (an emoji on a message) isn't a message to answer.
const IGNORED_TYPES = new Set(['reaction'])

// The one profile in the group with this number, or null (none, or more than one).
async function onlyProfile(tx: Pick<Database, 'select'>, organizationId: string, phone: string) {
  const rows = await tx
    .select({ id: guests.id })
    .from(guests)
    .where(
      and(
        eq(guests.organizationId, organizationId),
        eq(guests.phone, phone),
        isNull(guests.archivedAt),
      ),
    )
    .limit(2)
  return rows.length === 1 ? (rows[0]?.id ?? null) : null
}

// One message for the inbox, from either channel: the guest's (in), or on Instagram the hotel's own
// sent from the Instagram app (out, an echo).
export type StoredMessage = {
  channel: ConversationChannel
  // The conversation's key with the hotel: the guest's number, or their Instagram-scoped id.
  key: { guestPhone: string } | { instagramId: string }
  providerMessageId: string
  direction: 'in' | 'out'
  kind: 'text' | 'media'
  body: string
  at: Date
  // WhatsApp: the name the guest set, as last seen.
  name?: string | null
  // An echo: who the chat says sent it ("Sent from Instagram").
  sentByName?: string
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

const keyOf = (key: StoredMessage['key']) =>
  'guestPhone' in key
    ? eq(conversations.guestPhone, key.guestPhone)
    : eq(conversations.instagramId, key.instagramId)

// A message of a deleted chat (Delete chat kept its id): never brings the chat back.
async function deletedBefore(tx: Tx, hotel: InboxHotel, message: StoredMessage) {
  const [deleted] = await tx
    .select({ id: deletedChatMessages.id })
    .from(deletedChatMessages)
    .where(
      and(
        eq(deletedChatMessages.propertyId, hotel.propertyId),
        eq(deletedChatMessages.channel, message.channel),
        eq(deletedChatMessages.providerMessageId, message.providerMessageId),
      ),
    )
  return Boolean(deleted)
}

// An echo of Vento's own reply that Meta sent before the sender recorded its id: the reply is
// already in the chat (Sending, same text).
async function oursWaiting(tx: Tx, conversationId: string, body: string) {
  const [ours] = await tx
    .select({ id: conversationMessages.id })
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.conversationId, conversationId),
        eq(conversationMessages.direction, 'out'),
        eq(conversationMessages.status, 'sending'),
        isNull(conversationMessages.providerMessageId),
        // Meta may trim what it echoes back.
        sql`btrim(${conversationMessages.body}) = ${body.trim()}`,
      ),
    )
    .limit(1)
  return Boolean(ours)
}

// Stores one message in its conversation (made if new), in one transaction. Returns the
// conversation and whether it was new, or null when nothing was stored (a replay, a deleted chat's
// message, or an echo of Vento's own reply).
export async function storeMessage(
  db: Db,
  hotel: InboxHotel,
  message: StoredMessage,
  options: { now: Date; onCreated?: (tx: Tx, conversationId: string) => Promise<void> },
): Promise<{ id: string; created: boolean } | null> {
  const { now } = options
  const at = message.at
  const inbound = message.direction === 'in'
  return db.transaction(async (tx) => {
    if (await deletedBefore(tx, hotel, message)) return null
    const [created] = await tx
      .insert(conversations)
      .values({
        ...hotel,
        channel: message.channel,
        ...message.key,
        ...(message.name ? { whatsappName: message.name } : {}),
        lastMessageAt: at,
      })
      .onConflictDoNothing()
      .returning({ id: conversations.id })
    if (created && options.onCreated) await options.onCreated(tx, created.id)
    const [conversation] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.propertyId, hotel.propertyId),
          eq(conversations.organizationId, hotel.organizationId),
          eq(conversations.channel, message.channel),
          keyOf(message.key),
        ),
      )
      .for('update')
    if (!conversation) return null
    if (!inbound && (await oursWaiting(tx, conversation.id, message.body))) return null
    const [stored] = await tx
      .insert(conversationMessages)
      .values({
        ...hotel,
        conversationId: conversation.id,
        channel: message.channel,
        direction: message.direction,
        kind: message.kind,
        body: message.body,
        status: inbound ? 'received' : 'sent',
        providerMessageId: message.providerMessageId,
        ...(message.sentByName ? { sentByName: message.sentByName, sentAt: at } : {}),
        at,
      })
      .onConflictDoNothing()
      .returning({ id: conversationMessages.id })
    // A replay of a message already stored changes nothing.
    if (!stored) return null
    const newer = sql`${at}::timestamptz >= ${conversations.lastMessageAt}`
    await tx
      .update(conversations)
      .set({
        ...(inbound
          ? {
              unread: sql`${conversations.unread} + 1`,
              lastInboundAt: sql`greatest(${conversations.lastInboundAt}, ${at}::timestamptz)`,
            }
          : {}),
        lastMessageAt: sql`greatest(${conversations.lastMessageAt}, ${at}::timestamptz)`,
        lastPreview: sql`case when ${newer} then ${message.body.slice(0, PREVIEW)} else ${conversations.lastPreview} end`,
        lastDirection: sql`case when ${newer} then ${message.direction}::chat_direction else ${conversations.lastDirection} end`,
        ...(message.name ? { whatsappName: message.name } : {}),
        updatedAt: now,
      })
      .where(eq(conversations.id, conversation.id))
    return { id: conversation.id, created: Boolean(created) }
  })
}

// WhatsApp: stores each message; returns the conversation ids that got a new message.
export async function ingestMessages(
  db: Db,
  hotel: InboxHotel,
  messages: readonly InboundMessage[],
  options: { allFeatures?: boolean; now?: Date } = {},
): Promise<string[]> {
  const features = await loadFeatures(db, hotel.organizationId, options.allFeatures)
  // A suspended group (decision 0052) still keeps what guests write, for its staff to read once
  // it's back; nobody answers meanwhile (no conversation ids go back to the assistant).
  const paused = await isSuspended(db, hotel.organizationId)
  if (!paused && !features.includes('booking_engine')) return []
  const now = options.now ?? new Date()
  const touched: string[] = []
  for (const message of messages) {
    const phone = normalPhone(message.from)
    if (!phone || !message.id || IGNORED_TYPES.has(message.type ?? '')) continue
    const at = whenOf(message.timestamp, now)
    if (pastRetention(at, now)) continue
    const stored = await storeMessage(
      db,
      hotel,
      {
        channel: 'whatsapp',
        key: { guestPhone: phone },
        providerMessageId: message.id,
        direction: 'in',
        ...bodyOf(message),
        at,
        name: message.name?.trim().slice(0, 100) || null,
      },
      {
        now,
        onCreated: async (tx, conversationId) => {
          const guestId = await onlyProfile(tx, hotel.organizationId, phone)
          if (guestId) {
            await tx
              .update(conversations)
              .set({ guestId })
              .where(eq(conversations.id, conversationId))
          }
        },
      },
    )
    if (stored) touched.push(stored.id)
  }
  return paused ? [] : touched
}
