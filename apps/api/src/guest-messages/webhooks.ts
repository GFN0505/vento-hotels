// Delivery webhooks from ZeptoMail, Resend, Termii and Meta (spec: "Main path"), outside /rpc: no session, the
// raw body checked against the provider's signature before anything is read. A status only moves a
// message forward (sent → delivered → read, or sent → failed); an id we don't know is ignored. The
// webhook finds the message by the provider's id and changes its status only, so no payload can
// reach another group's data. A STOP reply opts the guest out of review requests. Bad signatures
// are logged without the body. Stage 4 brick 6: WhatsApp messages from guests go into the guest
// inbox (inbox/ingest.ts), and statuses move the inbox's own replies too.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import type { Context } from 'hono'
import { z } from 'zod'
import { askAssistant } from '../assistant/ask.ts'
import { cityLedgerMessageKnown, moveCityLedgerStatus } from '../city-ledger/reminders/status.ts'
import {
  guestMessageEarlyStatuses,
  guestMessageSettings,
  guestMessages,
} from '../db/schema/guest-messages.ts'
import { hotelForNumber, type InboundMessage, ingestMessages } from '../inbox/ingest.ts'
import { chatMessageKnown, moveChatStatus } from '../inbox/statuses.ts'
import { logger } from '../observability/log.ts'
import type { MessageDeps } from './context.ts'
import { guestsMessagedAt, isStop, normalPhone, optOut } from './opt-out.ts'

type Channel = 'email' | 'sms' | 'whatsapp'
type Update = { status: 'delivered' | 'read' | 'failed'; reason?: string; at: Date }

// Which statuses each update may move from.
const FROM: Record<Update['status'], ('sent' | 'delivered')[]> = {
  delivered: ['sent'],
  read: ['sent', 'delivered'],
  failed: ['sent'],
}

type Writer = Pick<MessageDeps['db'], 'update' | 'insert' | 'select'>

// Applies a provider's status; an id not recorded yet (the webhook beat the sender's write) is
// kept in guest_message_early_statuses and applied by applyEarlyStatuses when the id is recorded.
export async function applyStatus(
  deps: { db: Writer },
  channel: Channel,
  providerMessageId: string,
  update: Update,
): Promise<boolean> {
  if (channel === 'whatsapp' && (await moveChatStatus(deps.db, providerMessageId, update))) {
    return true
  }
  if (await moveStatus(deps.db, channel, providerMessageId, update)) return true
  if (channel === 'whatsapp' && (await chatMessageKnown(deps.db, providerMessageId))) return false
  const [known] = await deps.db
    .select({ id: guestMessages.id })
    .from(guestMessages)
    .where(
      and(
        eq(guestMessages.channel, channel),
        eq(guestMessages.providerMessageId, providerMessageId),
      ),
    )
  if (!known) {
    await deps.db
      .insert(guestMessageEarlyStatuses)
      .values({
        channel,
        providerMessageId,
        status: update.status,
        reason: update.reason ?? null,
        at: update.at,
      })
      .onConflictDoNothing()
  }
  return false
}

// Once the sender records a provider id: the statuses that arrived first, in order.
export async function applyEarlyStatuses(
  tx: Writer & Pick<MessageDeps['db'], 'delete'>,
  channel: Channel,
  providerMessageId: string,
) {
  const early = await tx
    .delete(guestMessageEarlyStatuses)
    .where(
      and(
        eq(guestMessageEarlyStatuses.channel, channel),
        eq(guestMessageEarlyStatuses.providerMessageId, providerMessageId),
      ),
    )
    .returning()
  const order = { delivered: 1, read: 2, failed: 3 } as Record<string, number>
  for (const event of early.sort((a, b) => (order[a.status] ?? 0) - (order[b.status] ?? 0))) {
    if (event.status !== 'delivered' && event.status !== 'read' && event.status !== 'failed') {
      continue
    }
    await moveStatus(tx, channel, providerMessageId, {
      status: event.status,
      at: event.at,
      ...(event.reason ? { reason: event.reason } : {}),
    })
  }
}

async function moveStatus(
  db: Pick<Writer, 'update'>,
  channel: Channel,
  providerMessageId: string,
  update: Update,
): Promise<boolean> {
  const at = update.at
  const changed = await db
    .update(guestMessages)
    .set({
      status: update.status,
      ...(update.status === 'delivered' ? { deliveredAt: at } : {}),
      ...(update.status === 'read' ? { readAt: at } : {}),
      ...(update.status === 'failed'
        ? { failedAt: at, reason: update.reason ?? 'Not delivered' }
        : {}),
    })
    .where(
      and(
        eq(guestMessages.channel, channel),
        eq(guestMessages.providerMessageId, providerMessageId),
        inArray(guestMessages.status, FROM[update.status]),
      ),
    )
    .returning({ id: guestMessages.id })
  return changed.length > 0
}

const failures = { signature: 0 }
export const messageWebhookFailures = failures

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function refused(c: Context, provider: string) {
  failures.signature++
  logger.warn({ provider }, 'Message webhook signature failed')
  return c.json({ ok: false }, 401)
}

// --- Resend (Svix signatures: HMAC-SHA256 of "id.timestamp.body" with the whsec_ secret) --------

const FIVE_MINUTES = 5 * 60

export function svixValid(
  secret: string,
  headers: { id: string; timestamp: string; signature: string },
  body: string,
  now = Date.now(),
): boolean {
  const seconds = Number(headers.timestamp)
  if (!Number.isFinite(seconds) || Math.abs(now / 1000 - seconds) > FIVE_MINUTES) return false
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key)
    .update(`${headers.id}.${headers.timestamp}.${body}`)
    .digest('base64')
  return headers.signature
    .split(' ')
    .map((part) => part.split(',')[1] ?? '')
    .some((given) => safeEqual(given, expected))
}

const resendSchema = z.object({
  type: z.string(),
  created_at: z.string().optional(),
  data: z
    .object({
      email_id: z.string(),
      // On email.bounced: Resend's words for why ("The recipient's mailbox does not exist").
      bounce: z
        .object({ message: z.string().max(500).optional() })
        .passthrough()
        .optional(),
    })
    .passthrough(),
})

const RESEND_EVENT: Record<string, EmailEvent | undefined> = {
  'email.delivered': 'delivered',
  'email.opened': 'opened',
  'email.bounced': 'bounced',
  'email.failed': 'failed',
  'email.complained': 'complained',
}

type EmailEvent = 'delivered' | 'opened' | 'bounced' | 'failed' | 'complained'

// One email provider's event into the ledgers, the same for Resend and ZeptoMail. Stage 5 brick 4:
// statements and reminders to corporate accounts get the provider's reason, and a complaint (marked
// as spam) fails them too; guest messages move delivered → read, or sent → failed. Statuses only
// move forward, so a repeated event changes nothing.
export async function applyEmailEvent(
  deps: Pick<MessageDeps, 'db'>,
  providerMessageId: string,
  event: EmailEvent,
  bounceMessage?: string,
): Promise<void> {
  const at = new Date()
  if (event !== 'opened') {
    const reason =
      event === 'bounced'
        ? `Email bounced${bounceMessage ? ` · ${bounceMessage}` : ''}`
        : event === 'complained'
          ? 'Marked as spam by the recipient'
          : 'Email not delivered'
    const status = event === 'delivered' ? 'delivered' : 'failed'
    if (await moveCityLedgerStatus(deps.db, providerMessageId, { status, reason, at })) return
    if (await cityLedgerMessageKnown(deps.db, providerMessageId)) return
  }
  if (event === 'complained') return
  await applyStatus(deps, 'email', providerMessageId, {
    status: event === 'delivered' ? 'delivered' : event === 'opened' ? 'read' : 'failed',
    reason: event === 'bounced' ? 'Email bounced' : 'Email not delivered',
    at,
  })
}

// --- ZeptoMail (producer-signature: "ts=…; s=…; s-algorithm=HmacSHA256", s the URL-encoded base64
// HMAC-SHA256 of the raw body with the Agent's Authentication Key; ts in milliseconds) ------------
// https://www.zoho.com/zeptomail/help/webhooks.html#alink8, checked 23 Dec 2026.

export function zeptoSignatureValid(
  key: string,
  header: string,
  body: string,
  now = Date.now(),
): boolean {
  const parts = new Map(
    header.split(';').flatMap((part) => {
      const at = part.indexOf('=')
      return at > 0 ? [[part.slice(0, at).trim(), part.slice(at + 1).trim()] as const] : []
    }),
  )
  const ts = Number(parts.get('ts'))
  const given = parts.get('s')
  // The algorithm is read only to refuse anything else, never to choose one (a downgrade).
  if (parts.get('s-algorithm') !== 'HmacSHA256' || !given) return false
  if (!Number.isFinite(ts) || Math.abs(now - ts) > FIVE_MINUTES * 1000) return false
  let decoded: string
  try {
    decoded = decodeURIComponent(given)
  } catch {
    return false
  }
  const expected = createHmac('sha256', key).update(body).digest('base64')
  return safeEqual(decoded, expected)
}

const zeptoDetail = z
  .object({
    reason: z.string().max(500).optional(),
    diagnostic_message: z.string().optional(),
  })
  .passthrough()
// The event's own name; "softbounce"/"hardbounce", "email_open", "fbl_complaint" in the docs.
const zeptoData = z
  .object({
    object: z.string().optional(),
    details: z.union([z.array(zeptoDetail), zeptoDetail]).optional(),
  })
  .passthrough()
const zeptoMessage = z
  .object({
    request_id: z.string().optional(),
    event_data: z.union([z.array(zeptoData), zeptoData]).optional(),
  })
  .passthrough()
const zeptoSchema = z
  .object({
    event_name: z.union([z.string(), z.array(z.string())]).optional(),
    event_message: z.union([z.array(zeptoMessage), zeptoMessage]),
  })
  .passthrough()

const asList = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value]

// ZeptoMail names events loosely ("hardbounce", "hard bounce", "email_open", "fbl_complaint"…):
// compared with letters only. A soft bounce is temporary (ZeptoMail keeps trying) and a click says
// nothing new, so both are ignored.
function zeptoEvent(name: string): EmailEvent | null {
  const n = name.toLowerCase().replace(/[^a-z]/g, '')
  if (n.includes('hardbounce')) return 'bounced'
  if (n.includes('fbl') || n.includes('feedbackloop') || n.includes('complaint')) {
    return 'complained'
  }
  if (n.includes('open')) return 'opened'
  if (n.includes('delivered')) return 'delivered'
  return null
}

export function zeptomailWebhook(deps: MessageDeps) {
  return async (c: Context) => {
    const key = deps.messages.webhooks.zeptomailKey
    const raw = await c.req.text()
    if (!key || !zeptoSignatureValid(key, c.req.header('producer-signature') ?? '', raw)) {
      return refused(c, 'zeptomail')
    }
    const parsed = zeptoSchema.safeParse(safeJson(raw))
    if (!parsed.success) return c.json({ ok: false }, 400)
    // Each message's event comes from its own data; the batch's event_name only when the batch
    // has exactly one, so a bounce and an open in one call never borrow each other's name.
    const names = asList(parsed.data.event_name)
    const batchEvent = names.length === 1 ? zeptoEvent(names[0] ?? '') : null
    for (const message of asList(parsed.data.event_message)) {
      if (!message.request_id) continue
      const data = asList(message.event_data)
      // A message that names its object is judged by it alone (a soft bounce stays ignored).
      const objects = data.flatMap((d) => (d.object ? [d.object] : []))
      const event = objects.length
        ? (objects.map(zeptoEvent).find((e) => e !== null) ?? null)
        : batchEvent
      if (!event) continue
      const reason = data.flatMap((d) => asList(d.details)).find((d) => d.reason)?.reason
      await applyEmailEvent(deps, message.request_id, event, reason)
    }
    return c.json({ ok: true })
  }
}

export function resendWebhook(deps: MessageDeps) {
  return async (c: Context) => {
    const secret = deps.messages.webhooks.resendSecret
    const raw = await c.req.text()
    if (
      !secret ||
      !svixValid(
        secret,
        {
          id: c.req.header('svix-id') ?? '',
          timestamp: c.req.header('svix-timestamp') ?? '',
          signature: c.req.header('svix-signature') ?? '',
        },
        raw,
      )
    ) {
      return refused(c, 'resend')
    }
    const parsed = resendSchema.safeParse(safeJson(raw))
    if (!parsed.success) return c.json({ ok: false }, 400)
    const { type, data } = parsed.data
    const event = RESEND_EVENT[type]
    if (event) await applyEmailEvent(deps, data.email_id, event, data.bounce?.message)
    return c.json({ ok: true })
  }
}

// --- Termii (X-Termii-Signature: HMAC-SHA512 of the body with the account's secret key) ---------

const termiiSchema = z
  .object({
    message_id: z.union([z.string(), z.number()]).optional(),
    status: z.string().optional(),
    type: z.string().optional(),
    sender: z.string().optional(),
    receiver: z.string().optional(),
    message: z.string().optional(),
  })
  .passthrough()

function termiiUpdate(status: string): Update | null {
  const s = status.toLowerCase()
  const at = new Date()
  if (s === 'delivered') return { status: 'delivered', at }
  if (s.includes('dnd')) return { status: 'failed', reason: 'Number is on Do Not Disturb', at }
  if (s.includes('failed') || s === 'rejected' || s === 'expired') {
    return { status: 'failed', reason: 'Number not reachable', at }
  }
  return null
}

export function termiiWebhook(deps: MessageDeps) {
  return async (c: Context) => {
    const secret = deps.messages.webhooks.termiiSecret
    const raw = await c.req.text()
    const given = c.req.header('x-termii-signature') ?? ''
    const expected = secret ? createHmac('sha512', secret).update(raw).digest('hex') : ''
    if (!secret || !given || !safeEqual(given.toLowerCase(), expected)) {
      return refused(c, 'termii')
    }
    const parsed = termiiSchema.safeParse(safeJson(raw))
    if (!parsed.success) return c.json({ ok: false }, 400)
    const event = parsed.data
    const status = event.status ?? ''
    // A reply from the guest ("Received"): STOP opts them out of review requests.
    if (/received|inbound/i.test(`${status} ${event.type ?? ''}`)) {
      // Termii's inbound: the guest's number is the sender, our sender ID the receiver.
      const phone = normalPhone(event.sender)
      if (phone && isStop(event.message ?? '')) {
        const receiver = event.receiver?.trim()
        await optOut(deps.db, {
          guestIds: await guestsMessagedAt(deps.db, deps.messages, phone, ['sms'], {
            ...(receiver && !normalPhone(receiver) ? { sender: receiver } : {}),
          }),
          how: 'Replied STOP by SMS',
        })
      }
      return c.json({ ok: true })
    }
    const update = termiiUpdate(status)
    if (update && event.message_id !== undefined) {
      await applyStatus(deps, 'sms', String(event.message_id), update)
    }
    return c.json({ ok: true })
  }
}

// --- Meta (X-Hub-Signature-256: "sha256=" + HMAC-SHA256 of the body with the app secret) --------

const metaSchema = z.object({
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              value: z
                .object({
                  metadata: z.object({ phone_number_id: z.string() }).partial().optional(),
                  statuses: z
                    .array(
                      z.object({
                        id: z.string(),
                        status: z.string(),
                        errors: z
                          .array(
                            z.object({ code: z.number().optional(), title: z.string().optional() }),
                          )
                          .optional(),
                      }),
                    )
                    .optional(),
                  contacts: z
                    .array(
                      z.object({
                        wa_id: z.string().optional(),
                        profile: z.object({ name: z.string().optional() }).optional(),
                      }),
                    )
                    .optional(),
                  messages: z
                    .array(
                      z.object({
                        id: z.string().optional(),
                        from: z.string(),
                        timestamp: z.string().optional(),
                        type: z.string().optional(),
                        text: z.object({ body: z.string() }).optional(),
                        button: z.object({ text: z.string().optional() }).optional(),
                      }),
                    )
                    .optional(),
                })
                .passthrough(),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
})

export function whatsappVerify(deps: MessageDeps) {
  return (c: Context) => {
    const token = deps.messages.webhooks.metaVerifyToken
    const given = c.req.query('hub.verify_token') ?? ''
    if (c.req.query('hub.mode') === 'subscribe' && token && safeEqual(given, token)) {
      return c.text(c.req.query('hub.challenge') ?? '')
    }
    return c.json({ ok: false }, 403)
  }
}

// Meta's X-Hub-Signature-256 over the raw body with the Vento app secret (WhatsApp and Instagram).
export function metaSigned(secret: string | undefined, given: string, raw: string): boolean {
  if (!secret) return false
  const expected = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`
  return safeEqual(given, expected)
}

export function whatsappWebhook(deps: MessageDeps) {
  return async (c: Context) => {
    const raw = await c.req.text()
    if (
      !metaSigned(
        deps.messages.webhooks.metaAppSecret,
        c.req.header('x-hub-signature-256') ?? '',
        raw,
      )
    ) {
      return refused(c, 'whatsapp')
    }
    const parsed = metaSchema.safeParse(safeJson(raw))
    if (!parsed.success) return c.json({ ok: false }, 400)
    for (const entry of parsed.data.entry) {
      for (const { value } of entry.changes) {
        for (const status of value.statuses ?? []) {
          const update: Update | null =
            status.status === 'delivered' || status.status === 'read'
              ? { status: status.status, at: new Date() }
              : status.status === 'failed'
                ? {
                    status: 'failed',
                    reason: status.errors?.[0]?.title ?? 'Not delivered on WhatsApp',
                    at: new Date(),
                  }
                : null
          if (update) await applyStatus(deps, 'whatsapp', status.id, update)
        }
        const numberId = value.metadata?.phone_number_id
        for (const message of value.messages ?? []) {
          if (!numberId || !isStop(message.text?.body ?? '')) continue
          await stopOnWhatsApp(deps, numberId, message.from)
        }
        if (numberId && value.messages?.length) await toInbox(deps, numberId, value)
      }
    }
    return c.json({ ok: true })
  }
}

type MetaValue = z.infer<typeof metaSchema>['entry'][number]['changes'][number]['value']

// The guests' messages into the hotel's inbox; a number no hotel has is ignored (200 to Meta).
async function toInbox(deps: MessageDeps, numberId: string, value: MetaValue) {
  const hotel = await hotelForNumber(deps.db, numberId)
  if (!hotel) return
  const names = new Map(
    (value.contacts ?? []).map((c) => [c.wa_id ?? '', c.profile?.name ?? undefined]),
  )
  const messages: InboundMessage[] = (value.messages ?? []).flatMap((m) =>
    m.id
      ? [
          {
            id: m.id,
            from: m.from,
            timestamp: m.timestamp,
            type: m.type,
            text: m.text?.body ?? m.button?.text,
            name: names.get(m.from),
          },
        ]
      : [],
  )
  const touched = await ingestMessages(deps.db, hotel, messages, {
    allFeatures: deps.messages.allFeatures ?? false,
  })
  askAssistant(deps.queue, touched)
}

// The hotel's number names the group; its guests with this phone stop getting review requests.
async function stopOnWhatsApp(deps: MessageDeps, numberId: string, from: string) {
  const phone = normalPhone(from)
  if (!phone) return
  const [hotel] = await deps.db
    .select({ organizationId: guestMessageSettings.organizationId })
    .from(guestMessageSettings)
    .where(
      and(
        eq(guestMessageSettings.whatsappPhoneNumberId, numberId),
        eq(guestMessageSettings.whatsappStatus, 'connected'),
      ),
    )
  if (!hotel) return
  const matched = await guestsMessagedAt(deps.db, deps.messages, phone, ['whatsapp', 'sms'], {
    organizationId: hotel.organizationId,
  })
  await optOut(deps.db, { guestIds: matched, how: 'Replied STOP on WhatsApp' })
}

export function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}
