// Replies from the inbox (spec: "Main path · Out" and "24-hour window"). The row is written first,
// with the composer's idempotency key (a double click or a retry finds it and sends nothing more),
// then the hotel's WhatsApp number is called outside the transaction, then Meta's id is recorded;
// delivery statuses come from the webhook. Free text only while the guest's last message is under 24
// hours old, checked here; after that only the hotel's follow-up template, once Meta approved it.
// Sends are never queued: a reply sent hours late would confuse the guest. Instagram (brick 7): free
// text for 24 hours, then a person's reply with Meta's HUMAN_AGENT tag up to 7 days, then nothing
// (no template); up to 1,000 characters.
import { ORPCError } from '@orpc/server'
import {
  type Conversation,
  type ConversationChannel,
  chatWindow,
  FOLLOW_UP_TEMPLATE,
  fillQuickReply,
  firstNameOf,
  hasSafetyLine,
  INBOX_RULES,
  type SendChatInput,
  type SendDetailsListInput,
  type SendFollowUpInput,
  sendChatSchema,
  sendDetailsListSchema,
  sendFollowUpSchema,
  utf8Bytes,
} from '@vento/shared'
import { and, eq, isNull, lt } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { guests } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { hotelSettings } from '../guest-messages/facts.ts'
import { CHECK_BEFORE_RESENDING, whatsappCredentials } from '../guest-messages/send.ts'
import { reportError } from '../observability/errors.ts'
import { INSTAGRAM_CLOSED } from '../providers/instagram.ts'
import { ProviderRejected } from '../providers/messaging.ts'
import { type Access, personOf } from '../tenancy/access.ts'
import {
  type ConversationRowDb,
  chatNotFound,
  conversationOf,
  type InboxDeps,
  requireInbox,
} from './context.ts'
import { instagramCredentials, instagramProvider } from './instagram.ts'
import { detailsListText } from './quick-replies.ts'
import { applyEarlyChatStatuses } from './statuses.ts'
import { conversationView } from './view.ts'

export type Settings = NonNullable<Awaited<ReturnType<typeof hotelSettings>>>
type MessageRow = typeof conversationMessages.$inferSelect

const NOT_CONNECTED: Record<ConversationChannel, string> = {
  whatsapp: 'Connect WhatsApp in Guest messages to send from Vento.',
  instagram: 'Connect Instagram in Guest messages to send from Vento.',
}
const NO_ANSWER: Record<ConversationChannel, string> = {
  whatsapp: "WhatsApp didn't answer. Try again.",
  instagram: "Instagram didn't answer. Try again.",
}

// A reply still Sending after this long lost its sender (the server stopped between writing the row
// and hearing from Meta). Meta may or may not have it, so it becomes Failed "Check before sending
// again" (brick 3's rule) and Try again is the person's call, never an automatic resend.
export const STALE_SEND_MS = 2 * 60_000

export async function failStaleSends(
  db: Pick<Database, 'update'>,
  conversationId: string,
  now = new Date(),
): Promise<void> {
  await db
    .update(conversationMessages)
    .set({ status: 'failed', reason: CHECK_BEFORE_RESENDING, failedAt: now, updatedAt: now })
    .where(
      and(
        eq(conversationMessages.conversationId, conversationId),
        eq(conversationMessages.direction, 'out'),
        eq(conversationMessages.status, 'sending'),
        isNull(conversationMessages.providerMessageId),
        lt(conversationMessages.updatedAt, new Date(now.getTime() - STALE_SEND_MS)),
      ),
    )
}

const refuse = (message: string, code: string) =>
  new ORPCError('BAD_REQUEST', { message, data: { code } })

export function windowClosed(name: string) {
  return refuse(
    `Over 24 hours since ${name}'s last message. WhatsApp only allows an approved template now.`,
    'WINDOW_CLOSED',
  )
}

export const instagramClosed = () => refuse(INSTAGRAM_CLOSED, 'WINDOW_CLOSED')

export async function connectedSettings(
  deps: InboxDeps,
  row: ConversationRowDb,
): Promise<Settings> {
  const settings = await hotelSettings(deps.db, row.organizationId, row.propertyId)
  const status = row.channel === 'instagram' ? settings?.instagramStatus : settings?.whatsappStatus
  if (!settings || status !== 'connected') {
    throw refuse(NOT_CONNECTED[row.channel], 'NOT_CONNECTED')
  }
  return settings
}

// Free text may go now: WhatsApp inside 24 hours; Instagram inside 7 days (tagged after 24 hours)
// and within its 1,000 characters.
export async function checkText(
  deps: InboxDeps,
  row: ConversationRowDb,
  text: string,
): Promise<void> {
  const window = chatWindow(row.channel, row.lastInboundAt, new Date())
  if (row.channel === 'instagram') {
    if (utf8Bytes(text) > INBOX_RULES.instagramMessageMax) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'Too long for Instagram. Shorten the reply.',
        data: { code: 'TOO_LONG', field: 'text' },
      })
    }
    if (window === 'closed') throw instagramClosed()
    return
  }
  if (window !== 'open') throw windowClosed((await firstNameFor(deps, row)) ?? 'the guest')
}

// The guest's first name for the template and the refusal: the profile's, else WhatsApp's.
export async function firstNameFor(
  deps: InboxDeps,
  row: ConversationRowDb,
): Promise<string | null> {
  if (row.guestId) {
    const [guest] = await deps.db
      .select({ firstName: guests.firstName })
      .from(guests)
      .where(and(eq(guests.organizationId, row.organizationId), eq(guests.id, row.guestId)))
    if (guest) return guest.firstName
  }
  const name = row.whatsappName ?? row.instagramName
  return name ? firstNameOf(name) : null
}

// A key used before: the same chat's message is the answer; another chat's is a mistake.
export async function replayed(
  deps: InboxDeps,
  access: Access,
  key: string,
  conversationId: string,
) {
  const [row] = await deps.db
    .select({ conversationId: conversationMessages.conversationId })
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.organizationId, access.organizationId),
        eq(conversationMessages.idempotencyKey, key),
      ),
    )
  if (!row) return false
  if (row.conversationId !== conversationId) {
    throw new ORPCError('CONFLICT', { message: 'That message was already sent in another chat.' })
  }
  return true
}

// Writes the row (Sending) and moves the chat's last message, in one transaction.
export async function writeOutgoing(
  deps: InboxDeps,
  access: Access,
  conversationId: string,
  message: { kind: 'text' | 'template'; body: string; key: string },
  check: (row: ConversationRowDb) => Promise<void>,
): Promise<{ row: ConversationRowDb; message: MessageRow } | null> {
  try {
    return await deps.db.transaction(async (tx) => {
      const row = await conversationOf(tx, access, conversationId, { lock: true })
      await check(row)
      const now = new Date()
      const [stored] = await tx
        .insert(conversationMessages)
        .values({
          organizationId: row.organizationId,
          propertyId: row.propertyId,
          conversationId: row.id,
          channel: row.channel,
          direction: 'out',
          kind: message.kind,
          body: message.body,
          status: 'sending',
          idempotencyKey: message.key,
          sentByMemberId: personOf(access),
          sentByName: access.userName,
          at: now,
        })
        .returning()
      if (!stored) throw new Error('chat message not stored')
      await tx
        .update(conversations)
        .set({
          lastMessageAt: now,
          lastPreview: message.body.slice(0, 120),
          lastDirection: 'out',
          // Brick 8: a person answering silences the booking assistant in this chat, taken over
          // or not, until someone clicks Let the assistant answer.
          assistantHandedOverAt: row.assistantHandedOverAt ?? now,
          updatedAt: now,
        })
        .where(eq(conversations.id, row.id))
      return { row, message: stored }
    })
  } catch (error) {
    // Two presses at once: the other one wrote it.
    if (isUniqueViolation(error)) return null
    throw error
  }
}

// Calls the hotel's number and records what happened. Never throws for the provider's answer. The
// booking assistant's replies (brick 8) go out through here too.
export async function deliver(
  deps: InboxDeps,
  settings: Settings,
  row: ConversationRowDb,
  message: MessageRow,
  parameters: string[],
): Promise<void> {
  let outcome: { id: string } | { reason: string }
  try {
    outcome = await callProvider(deps, settings, row, message, parameters)
  } catch (error) {
    if (!(error instanceof ProviderRejected)) reportError(error, 'inbox.send')
    outcome = { reason: error instanceof ProviderRejected ? error.message : NO_ANSWER[row.channel] }
  }
  const now = new Date()
  await deps.db.transaction(async (tx) => {
    if ('id' in outcome) {
      await tx
        .update(conversationMessages)
        .set({ status: 'sent', providerMessageId: outcome.id, sentAt: now, updatedAt: now })
        .where(
          and(eq(conversationMessages.id, message.id), eq(conversationMessages.status, 'sending')),
        )
      await applyEarlyChatStatuses(tx, outcome.id)
    } else {
      await tx
        .update(conversationMessages)
        .set({ status: 'failed', reason: outcome.reason, failedAt: now, updatedAt: now })
        .where(
          and(eq(conversationMessages.id, message.id), eq(conversationMessages.status, 'sending')),
        )
    }
  })
}

// The chat's own channel: Instagram's text (tagged as a person's reply after 24 hours), or
// WhatsApp's text or follow-up template.
function callProvider(
  deps: InboxDeps,
  settings: Settings,
  row: ConversationRowDb,
  message: MessageRow,
  parameters: string[],
): Promise<{ id: string }> {
  if (row.channel === 'instagram') {
    return instagramProvider(deps.messages, settings).sendText(instagramCredentials(settings), {
      to: row.instagramId ?? '',
      text: message.body,
      humanAgent: chatWindow('instagram', row.lastInboundAt, new Date()) === 'human_agent',
    })
  }
  const provider = settings.whatsappDemo ? deps.messages.demoWhatsApp : deps.messages.whatsapp
  const credentials = whatsappCredentials(settings)
  const to = row.guestPhone ?? ''
  return message.kind === 'template'
    ? provider.sendTemplate(credentials, {
        to,
        template: settings.whatsappFollowUpTemplate,
        language: settings.whatsappFollowUpLanguage,
        parameters,
      })
    : provider.sendText(credentials, { to, text: message.body })
}

export async function hotelName(deps: InboxDeps, propertyId: string): Promise<string> {
  const [hotel] = await deps.db
    .select({ name: properties.name })
    .from(properties)
    .where(eq(properties.id, propertyId))
  return hotel?.name ?? ''
}

export async function sendText(
  deps: InboxDeps,
  access: Access,
  input: SendChatInput,
): Promise<Conversation> {
  requireInbox(access)
  const ask = sendChatSchema.parse(input)
  if (await replayed(deps, access, ask.idempotencyKey, ask.conversationId)) {
    return conversationView(deps.db, access, ask.conversationId)
  }
  const held: { settings?: Settings } = {}
  const written = await writeOutgoing(
    deps,
    access,
    ask.conversationId,
    { kind: 'text', body: ask.text, key: ask.idempotencyKey },
    async (row) => {
      held.settings = await connectedSettings(deps, row)
      await checkText(deps, row, ask.text)
    },
  )
  if (written && held.settings) {
    await deliver(deps, held.settings, written.row, written.message, [])
  }
  return conversationView(deps.db, access, ask.conversationId)
}

// Stage 6: Send details list, one click: the hotel's list, filled, through the same path and window
// rules as a typed reply (it's a person's reply).
export async function sendDetailsList(
  deps: InboxDeps,
  access: Access,
  input: SendDetailsListInput,
): Promise<Conversation> {
  requireInbox(access)
  const ask = sendDetailsListSchema.parse(input)
  if (await replayed(deps, access, ask.idempotencyKey, ask.conversationId)) {
    return conversationView(deps.db, access, ask.conversationId)
  }
  const row = await conversationOf(deps.db, access, ask.conversationId)
  const text = fillQuickReply(await detailsListText(deps.db, row.organizationId, row.propertyId), {
    guest_first_name: (await firstNameFor(deps, row)) ?? 'there',
    hotel_name: await hotelName(deps, row.propertyId),
  })
  // A hotel's list can't drop the safety line (saveDetailsList), and neither can a send.
  if (!hasSafetyLine(text)) {
    throw new ORPCError('BAD_REQUEST', {
      message:
        'The details list is missing the line asking guests not to send card or ID numbers. Edit it in Quick replies.',
      data: { code: 'NO_SAFETY_LINE' },
    })
  }
  return sendText(deps, access, {
    conversationId: row.id,
    idempotencyKey: ask.idempotencyKey,
    text,
  })
}

export async function sendFollowUp(
  deps: InboxDeps,
  access: Access,
  input: SendFollowUpInput,
): Promise<Conversation> {
  requireInbox(access)
  const ask = sendFollowUpSchema.parse(input)
  if (await replayed(deps, access, ask.idempotencyKey, ask.conversationId)) {
    return conversationView(deps.db, access, ask.conversationId)
  }
  const row = await conversationOf(deps.db, access, ask.conversationId)
  if (row.channel !== 'whatsapp') {
    throw refuse(
      'Instagram has no follow-up template. Reply while the chat is open.',
      'NO_TEMPLATE',
    )
  }
  const settings = await connectedSettings(deps, row)
  if (settings.whatsappFollowUpStatus !== 'approved') {
    throw refuse('Set up the follow-up template in Guest messages.', 'FOLLOW_UP_NOT_APPROVED')
  }
  const values = {
    guest_first_name: (await firstNameFor(deps, row)) ?? 'there',
    hotel_name: await hotelName(deps, row.propertyId),
  }
  const written = await writeOutgoing(
    deps,
    access,
    row.id,
    {
      kind: 'template',
      body: fillQuickReply(FOLLOW_UP_TEMPLATE.text, values),
      key: ask.idempotencyKey,
    },
    async () => {},
  )
  if (written) {
    await deliver(deps, settings, written.row, written.message, [
      values.guest_first_name,
      values.hotel_name,
    ])
  }
  return conversationView(deps.db, access, row.id)
}

// Try again on a failed reply: the same row, sent once more (a text only inside the window).
export async function retryMessage(
  deps: InboxDeps,
  access: Access,
  input: { messageId: string },
): Promise<Conversation> {
  requireInbox(access)
  const [found] = await deps.db
    .select({ conversationId: conversationMessages.conversationId })
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.id, input.messageId),
        eq(conversationMessages.organizationId, access.organizationId),
      ),
    )
  if (!found) throw chatNotFound()
  const held: { settings?: Settings } = {}
  const claimed = await deps.db.transaction(async (tx) => {
    const row = await conversationOf(tx, access, found.conversationId, { lock: true })
    await failStaleSends(tx, row.id)
    const [message] = await tx
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.id, input.messageId))
      .for('update')
    if (message?.direction !== 'out' || message.status !== 'failed') return null
    const settings = await connectedSettings(deps, row)
    held.settings = settings
    if (message.kind === 'text') await checkText(deps, row, message.body)
    if (message.kind === 'template' && settings.whatsappFollowUpStatus !== 'approved') {
      throw refuse('Set up the follow-up template in Guest messages.', 'FOLLOW_UP_NOT_APPROVED')
    }
    const [again] = await tx
      .update(conversationMessages)
      .set({ status: 'sending', reason: null, failedAt: null, updatedAt: new Date() })
      .where(eq(conversationMessages.id, message.id))
      .returning()
    return again ? { row, message: again } : null
  })
  if (claimed && held.settings) {
    const parameters =
      claimed.message.kind === 'template'
        ? [
            (await firstNameFor(deps, claimed.row)) ?? 'there',
            await hotelName(deps, claimed.row.propertyId),
          ]
        : []
    await deliver(deps, held.settings, claimed.row, claimed.message, parameters)
  }
  return conversationView(deps.db, access, found.conversationId)
}
