// Instagram messaging webhook (Stage 4 brick 7, spec: "Main path · In"), outside /rpc like brick 3's
// WhatsApp one: the same verify handshake (hub.verify_token), the raw body checked against
// X-Hub-Signature-256 with the Vento app secret before anything is read. Only `object: "instagram"`
// is read; each `messaging` event's hotel is found by its Instagram account id alone (the recipient
// of a guest's message, the sender of an echo); an account no hotel has is ignored with 200, so
// Meta doesn't retry. Reactions and anything else are left out.

import type { Context } from 'hono'
import { z } from 'zod'
import { askAssistant } from '../assistant/ask.ts'
import type { InboxHotel } from '../inbox/ingest.ts'
import {
  accountOf,
  hotelForInstagram,
  type InstagramEvent,
  ingestInstagram,
} from '../inbox/instagram.ts'
import type { JobQueue } from '../jobs/queue.ts'
import type { MessageDeps } from './context.ts'
import { metaSigned, refused, safeJson } from './webhooks.ts'

const eventSchema = z
  .object({
    sender: z.object({ id: z.string() }),
    recipient: z.object({ id: z.string() }),
    timestamp: z.union([z.number(), z.string()]).optional(),
    message: z
      .object({
        mid: z.string(),
        text: z.string().optional(),
        is_echo: z.boolean().optional(),
        is_deleted: z.boolean().optional(),
        is_unsupported: z.boolean().optional(),
        attachments: z.array(z.object({ type: z.string() }).passthrough()).optional(),
        reply_to: z
          .object({ story: z.object({}).passthrough().optional() })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
    read: z.object({ mid: z.string() }).passthrough().optional(),
  })
  .passthrough()

const instagramSchema = z.object({
  object: z.string(),
  entry: z
    .array(z.object({ messaging: z.array(z.unknown()).default([]) }).passthrough())
    .default([]),
})

// Meta's event in the inbox's words; null for anything the inbox doesn't take (a reaction).
export function eventOf(raw: unknown): InstagramEvent | null {
  const parsed = eventSchema.safeParse(raw)
  if (!parsed.success) return null
  const { sender, recipient, timestamp, message, read } = parsed.data
  if (!message && !read) return null
  return {
    sender: sender.id,
    recipient: recipient.id,
    timestamp,
    read,
    message: message && {
      mid: message.mid,
      text: message.text,
      isEcho: message.is_echo,
      isDeleted: message.is_deleted,
      isUnsupported: message.is_unsupported,
      attachmentType: message.attachments?.[0]?.type,
      storyReply: Boolean(message.reply_to?.story),
    },
  }
}

export function instagramWebhook(deps: MessageDeps & { queue?: JobQueue | undefined }) {
  return async (c: Context) => {
    const raw = await c.req.text()
    const given = c.req.header('x-hub-signature-256') ?? ''
    if (!metaSigned(deps.messages.webhooks.metaAppSecret, given, raw)) {
      return refused(c, 'instagram')
    }
    const parsed = instagramSchema.safeParse(safeJson(raw))
    if (!parsed.success) return c.json({ ok: false }, 400)
    if (parsed.data.object !== 'instagram') return c.json({ ok: true })
    // Per account: its hotel (looked up once) and its events, in Meta's order.
    const byAccount = new Map<string, InstagramEvent[]>()
    for (const entry of parsed.data.entry) {
      for (const item of entry.messaging) {
        const event = eventOf(item)
        if (!event) continue
        const account = accountOf(event)
        byAccount.set(account, [...(byAccount.get(account) ?? []), event])
      }
    }
    for (const [account, events] of byAccount) {
      const hotel: InboxHotel | null = await hotelForInstagram(deps.db, account)
      if (!hotel) continue
      const touched = await ingestInstagram(deps, hotel, events, {
        allFeatures: deps.messages.allFeatures ?? false,
        queue: deps.queue,
      })
      // Echoes of the hotel's own messages queue nothing useful: the turn finds no guest waiting.
      askAssistant(deps.queue, touched)
    }
    return c.json({ ok: true })
  }
}
