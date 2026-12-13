// A guest's WhatsApp message into the inbox (spec: "Main path · In"), inline in brick 3's signed
// webhook, one small transaction per message. The hotel is found by Meta's phone_number_id (never by
// anything else in the payload); the conversation by hotel × the guest's number (E.164); the message
// is stored once (hotel × Meta's id: a replay is a no-op). A new conversation is linked to a guest
// profile only when exactly one profile in the group has that number. Text is kept as sent; other
// kinds are a line saying what was sent (no media download); reactions are left out. A group with
// booking_engine off gets nothing stored. A late replay never brings a chat back: a message older
// than the retention window, or one from a deleted chat (its id kept without text), is dropped.
import { INBOX_RULES, mediaLine } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversationMessages, conversations, deletedChatMessages } from '../db/schema/inbox.ts'
import { guests } from '../db/schema/reservations.ts'
import { normalPhone } from '../guest-messages/opt-out.ts'
import { loadFeatures } from '../tenancy/access.ts'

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

// The hotel whose WhatsApp number this is; Demo WhatsApp numbers never come from Meta.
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

function whenOf(timestamp: string | undefined, now: Date): Date {
  const seconds = Number(timestamp)
  if (!Number.isFinite(seconds) || seconds <= 0) return now
  const at = new Date(seconds * 1000)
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

// Stores each message; returns the conversation ids that got a new message.
export async function ingestMessages(
  db: Db,
  hotel: InboxHotel,
  messages: readonly InboundMessage[],
  options: { allFeatures?: boolean; now?: Date } = {},
): Promise<string[]> {
  const features = await loadFeatures(db, hotel.organizationId, options.allFeatures)
  if (!features.includes('booking_engine')) return []
  const now = options.now ?? new Date()
  const touched: string[] = []
  for (const message of messages) {
    const phone = normalPhone(message.from)
    if (!phone || !message.id || IGNORED_TYPES.has(message.type ?? '')) continue
    const at = whenOf(message.timestamp, now)
    if (pastRetention(at, now)) continue
    const { kind, body } = bodyOf(message)
    const name = message.name?.trim().slice(0, 100) || null
    const id = await db.transaction(async (tx) => {
      const [deleted] = await tx
        .select({ id: deletedChatMessages.id })
        .from(deletedChatMessages)
        .where(
          and(
            eq(deletedChatMessages.propertyId, hotel.propertyId),
            eq(deletedChatMessages.providerMessageId, message.id),
          ),
        )
      if (deleted) return null
      const [created] = await tx
        .insert(conversations)
        .values({ ...hotel, guestPhone: phone, whatsappName: name, lastMessageAt: at })
        .onConflictDoNothing({
          target: [conversations.propertyId, conversations.channel, conversations.guestPhone],
        })
        .returning({ id: conversations.id })
      if (created) {
        const guestId = await onlyProfile(tx, hotel.organizationId, phone)
        if (guestId) {
          await tx.update(conversations).set({ guestId }).where(eq(conversations.id, created.id))
        }
      }
      const [conversation] = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.propertyId, hotel.propertyId),
            eq(conversations.organizationId, hotel.organizationId),
            eq(conversations.channel, 'whatsapp'),
            eq(conversations.guestPhone, phone),
          ),
        )
        .for('update')
      if (!conversation) return null
      const [stored] = await tx
        .insert(conversationMessages)
        .values({
          ...hotel,
          conversationId: conversation.id,
          direction: 'in',
          kind,
          body,
          status: 'received',
          providerMessageId: message.id,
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
          unread: sql`${conversations.unread} + 1`,
          lastInboundAt: sql`greatest(${conversations.lastInboundAt}, ${at}::timestamptz)`,
          lastMessageAt: sql`greatest(${conversations.lastMessageAt}, ${at}::timestamptz)`,
          lastPreview: sql`case when ${newer} then ${body.slice(0, PREVIEW)} else ${conversations.lastPreview} end`,
          lastDirection: sql`case when ${newer} then 'in'::chat_direction else ${conversations.lastDirection} end`,
          ...(name ? { whatsappName: name } : {}),
          updatedAt: now,
        })
        .where(eq(conversations.id, conversation.id))
      return conversation.id
    })
    if (id) touched.push(id)
  }
  return touched
}
