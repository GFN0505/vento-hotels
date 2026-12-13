// Instagram DMs into the guest inbox (Stage 4 brick 7, spec: docs/specs/stage-4-instagram-inbox.md,
// "Main path · In"), inline in the signed Instagram webhook. The hotel is found only by its
// Instagram account id (the recipient of a guest's message, the sender of an echo); the
// conversation by hotel × the guest's Instagram-scoped id; each message is stored once (hotel ×
// channel × Meta's id). Text as sent; attachments, story mentions and unsupported kinds as a line;
// a story reply keeps the guest's words after "Replied to your story"; reactions are left out. An
// echo of a message the hotel sent from the Instagram app is stored as "Sent from Instagram"; an
// echo of Vento's own reply is not (it is already there). A guest's unsend removes that message's
// text. Instagram reports read, not delivered. A new chat's name and @username come from Meta's
// profile call, once, after the message is stored (never inside the transaction); "Instagram
// guest" if it fails.
import { INBOX_RULES, mediaLine, SENT_FROM_INSTAGRAM, UNSENT_LINE } from '@vento/shared'
import { and, eq, inArray, lte } from 'drizzle-orm'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import type { MessagingSettings } from '../guest-messages/context.ts'
import { hotelSettings } from '../guest-messages/facts.ts'
import { logger } from '../observability/log.ts'
import { openSecret } from '../paystack/secrets.ts'
import type { InstagramCredentials } from '../providers/instagram.ts'
import { loadFeatures } from '../tenancy/access.ts'
import type { InboxDeps } from './context.ts'
import { type InboxHotel, pastRetention, storeMessage, whenOf } from './ingest.ts'

export type InstagramEvent = {
  // The guest's IGSID on their message; the hotel's account on an echo.
  sender: string
  recipient: string
  timestamp?: number | string | undefined
  message?:
    | {
        mid: string
        text?: string | undefined
        isEcho?: boolean | undefined
        isDeleted?: boolean | undefined
        isUnsupported?: boolean | undefined
        attachmentType?: string | undefined
        storyReply?: boolean | undefined
      }
    | undefined
  // Instagram's read receipt: the hotel's message the guest has seen (and every one before it).
  read?: { mid: string } | undefined
}

type Settings = NonNullable<Awaited<ReturnType<typeof hotelSettings>>>
type Db = InboxDeps['db']

// The hotel's account in the event: the guest writes to it, an echo comes from it.
export const accountOf = (event: InstagramEvent) =>
  event.message?.isEcho ? event.sender : event.recipient

// The hotel whose Instagram account this is; Demo Instagram accounts never come from Meta.
export async function hotelForInstagram(
  db: Pick<Db, 'select'>,
  accountId: string,
): Promise<InboxHotel | null> {
  const [row] = await db
    .select({
      organizationId: guestMessageSettings.organizationId,
      propertyId: guestMessageSettings.propertyId,
    })
    .from(guestMessageSettings)
    .where(
      and(
        eq(guestMessageSettings.instagramAccountId, accountId),
        eq(guestMessageSettings.instagramDemo, false),
      ),
    )
  return row ?? null
}

export function instagramCredentials(settings: Settings): InstagramCredentials {
  if (settings.instagramDemo) return { accountId: 'demo', token: 'demo' }
  return {
    accountId: settings.instagramAccountId ?? '',
    // Opened only for this call, never logged.
    token: settings.instagramTokenSealed ? openSecret(settings.instagramTokenSealed) : '',
  }
}

export const instagramProvider = (messages: MessagingSettings, settings: Settings) =>
  settings.instagramDemo ? messages.demoInstagram : messages.instagram

// What the chat shows for an Instagram message.
export function instagramBody(message: NonNullable<InstagramEvent['message']>): {
  kind: 'text' | 'media'
  body: string
} {
  const text = message.text?.trim().slice(0, INBOX_RULES.messageMax - 30)
  if (message.storyReply) {
    return text
      ? { kind: 'text', body: `Replied to your story: ${text}` }
      : { kind: 'media', body: 'Replied to your story · open Instagram to see it' }
  }
  if (message.attachmentType)
    return { kind: 'media', body: mediaLine(message.attachmentType, 'instagram') }
  if (text && !message.isUnsupported) return { kind: 'text', body: text }
  return { kind: 'media', body: mediaLine(undefined, 'instagram') }
}

// Read: the message the guest saw and every earlier reply in that chat.
async function markRead(db: Db, hotel: InboxHotel, mid: string, at: Date) {
  const [seen] = await db
    .select({ conversationId: conversationMessages.conversationId, at: conversationMessages.at })
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.propertyId, hotel.propertyId),
        eq(conversationMessages.channel, 'instagram'),
        eq(conversationMessages.providerMessageId, mid),
        eq(conversationMessages.direction, 'out'),
      ),
    )
  if (!seen) return
  await db
    .update(conversationMessages)
    .set({ status: 'read', readAt: at, updatedAt: new Date() })
    .where(
      and(
        eq(conversationMessages.conversationId, seen.conversationId),
        eq(conversationMessages.direction, 'out'),
        inArray(conversationMessages.status, ['sent', 'delivered']),
        lte(conversationMessages.at, seen.at),
      ),
    )
}

// The guest unsent a message: its text goes; a line says it was there.
async function unsend(db: Db, hotel: InboxHotel, mid: string) {
  await db.transaction(async (tx) => {
    const [gone] = await tx
      .update(conversationMessages)
      .set({ kind: 'media', body: UNSENT_LINE, updatedAt: new Date() })
      .where(
        and(
          eq(conversationMessages.propertyId, hotel.propertyId),
          eq(conversationMessages.channel, 'instagram'),
          eq(conversationMessages.providerMessageId, mid),
          eq(conversationMessages.direction, 'in'),
        ),
      )
      .returning({
        conversationId: conversationMessages.conversationId,
        at: conversationMessages.at,
      })
    if (!gone) return
    // The list's preview mustn't keep the words either.
    await tx
      .update(conversations)
      .set({ lastPreview: UNSENT_LINE, updatedAt: new Date() })
      .where(
        and(eq(conversations.id, gone.conversationId), eq(conversations.lastMessageAt, gone.at)),
      )
  })
}

// A new chat's name and @username, once. Meta's answer is outside any transaction; a failure
// leaves "Instagram guest".
async function fetchProfile(
  deps: InboxDeps,
  settings: Settings | null,
  conversationId: string,
  guestId: string,
) {
  if (!settings) return
  try {
    const profile = await instagramProvider(deps.messages, settings).profile(
      instagramCredentials(settings),
      guestId,
    )
    await deps.db
      .update(conversations)
      .set({
        instagramName: profile.name?.slice(0, 100) ?? null,
        instagramUsername: profile.username?.slice(0, 60) ?? null,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversationId))
  } catch {
    // No guest data in the log: the hotel and that the call failed.
    logger.warn({ propertyId: settings.propertyId }, 'Instagram profile not available')
  }
}

// Stores the hotel's events; returns the conversation ids that got a new message.
export async function ingestInstagram(
  deps: InboxDeps,
  hotel: InboxHotel,
  events: readonly InstagramEvent[],
  options: { allFeatures?: boolean; now?: Date } = {},
): Promise<string[]> {
  const features = await loadFeatures(deps.db, hotel.organizationId, options.allFeatures)
  if (!features.includes('booking_engine')) return []
  const now = options.now ?? new Date()
  const touched: string[] = []
  const created: { id: string; guestId: string }[] = []
  for (const event of events) {
    const at = whenOf(event.timestamp, now)
    if (event.read?.mid) {
      await markRead(deps.db, hotel, event.read.mid, at)
      continue
    }
    const message = event.message
    if (!message?.mid) continue
    if (message.isDeleted) {
      await unsend(deps.db, hotel, message.mid)
      continue
    }
    if (pastRetention(at, now)) continue
    const echo = Boolean(message.isEcho)
    const guestId = echo ? event.recipient : event.sender
    const stored = await storeMessage(
      deps.db,
      hotel,
      {
        channel: 'instagram',
        key: { instagramId: guestId },
        providerMessageId: message.mid,
        direction: echo ? 'out' : 'in',
        ...instagramBody(message),
        at,
        ...(echo ? { sentByName: SENT_FROM_INSTAGRAM } : {}),
      },
      { now },
    )
    if (!stored) continue
    touched.push(stored.id)
    if (stored.created) created.push({ id: stored.id, guestId })
  }
  if (created.length > 0) {
    const settings = await hotelSettings(deps.db, hotel.organizationId, hotel.propertyId)
    for (const chat of created) await fetchProfile(deps, settings, chat.id, chat.guestId)
  }
  return touched
}
