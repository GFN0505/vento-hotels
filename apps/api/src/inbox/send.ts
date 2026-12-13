// Replies from the inbox (spec: "Main path · Out" and "24-hour window"). The row is written first,
// with the composer's idempotency key (a double click or a retry finds it and sends nothing more),
// then the hotel's WhatsApp number is called outside the transaction, then Meta's id is recorded;
// delivery statuses come from the webhook. Free text only while the guest's last message is under 24
// hours old, checked here; after that only the hotel's follow-up template, once Meta approved it.
// Sends are never queued: a reply sent hours late would confuse the guest.
import { ORPCError } from '@orpc/server'
import {
  type Conversation,
  FOLLOW_UP_TEMPLATE,
  fillQuickReply,
  firstNameOf,
  type SendChatInput,
  type SendFollowUpInput,
  sendChatSchema,
  sendFollowUpSchema,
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
import { ProviderRejected } from '../providers/messaging.ts'
import { type Access, personOf } from '../tenancy/access.ts'
import {
  type ConversationRowDb,
  chatNotFound,
  conversationOf,
  type InboxDeps,
  requireInbox,
} from './context.ts'
import { applyEarlyChatStatuses } from './statuses.ts'
import { conversationView, windowOpen } from './view.ts'

type Settings = NonNullable<Awaited<ReturnType<typeof hotelSettings>>>
type MessageRow = typeof conversationMessages.$inferSelect

export const NOT_CONNECTED = 'Connect WhatsApp in Guest messages to send from Vento.'
export const NO_ANSWER = "WhatsApp didn't answer. Try again."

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

async function connectedSettings(deps: InboxDeps, row: ConversationRowDb): Promise<Settings> {
  const settings = await hotelSettings(deps.db, row.organizationId, row.propertyId)
  if (settings?.whatsappStatus !== 'connected') throw refuse(NOT_CONNECTED, 'NOT_CONNECTED')
  return settings
}

// The guest's first name for the template and the refusal: the profile's, else WhatsApp's.
async function firstNameFor(deps: InboxDeps, row: ConversationRowDb): Promise<string | null> {
  if (row.guestId) {
    const [guest] = await deps.db
      .select({ firstName: guests.firstName })
      .from(guests)
      .where(and(eq(guests.organizationId, row.organizationId), eq(guests.id, row.guestId)))
    if (guest) return guest.firstName
  }
  return row.whatsappName ? firstNameOf(row.whatsappName) : null
}

// A key used before: the same chat's message is the answer; another chat's is a mistake.
async function replayed(deps: InboxDeps, access: Access, key: string, conversationId: string) {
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
async function writeOutgoing(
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

// Calls the hotel's number and records what happened. Never throws for the provider's answer.
async function deliver(
  deps: InboxDeps,
  settings: Settings,
  row: ConversationRowDb,
  message: MessageRow,
  parameters: string[],
): Promise<void> {
  const provider = settings.whatsappDemo ? deps.messages.demoWhatsApp : deps.messages.whatsapp
  const credentials = whatsappCredentials(settings)
  let outcome: { id: string } | { reason: string }
  try {
    outcome =
      message.kind === 'template'
        ? await provider.sendTemplate(credentials, {
            to: row.guestPhone,
            template: settings.whatsappFollowUpTemplate,
            language: settings.whatsappFollowUpLanguage,
            parameters,
          })
        : await provider.sendText(credentials, { to: row.guestPhone, text: message.body })
  } catch (error) {
    if (!(error instanceof ProviderRejected)) reportError(error, 'inbox.send')
    outcome = { reason: error instanceof ProviderRejected ? error.message : NO_ANSWER }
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

async function hotelName(deps: InboxDeps, propertyId: string): Promise<string> {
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
      if (!windowOpen(row.lastInboundAt, new Date())) {
        throw windowClosed((await firstNameFor(deps, row)) ?? 'the guest')
      }
    },
  )
  if (written && held.settings) {
    await deliver(deps, held.settings, written.row, written.message, [])
  }
  return conversationView(deps.db, access, ask.conversationId)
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
    if (message.kind === 'text' && !windowOpen(row.lastInboundAt, new Date())) {
      throw windowClosed((await firstNameFor(deps, row)) ?? 'the guest')
    }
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
