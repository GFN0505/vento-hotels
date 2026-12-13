// Meta's delivery statuses for the inbox's own messages (spec: "Main path · Out"), from brick 3's
// WhatsApp webhook: found by Meta's id only (it is globally unique and the payload is signed), and a
// status only moves forward (sent → delivered → read, or sent → failed). A status that arrives
// before the sender records Meta's id waits in brick 3's early statuses and is applied then.
// WhatsApp's only: Instagram's read receipts are applied by inbox/instagram.ts.
import { and, eq, inArray } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { guestMessageEarlyStatuses } from '../db/schema/guest-messages.ts'
import { conversationMessages } from '../db/schema/inbox.ts'

export type ChatUpdate = { status: 'delivered' | 'read' | 'failed'; reason?: string; at: Date }

const FROM: Record<ChatUpdate['status'], ('sending' | 'sent' | 'delivered')[]> = {
  delivered: ['sending', 'sent'],
  read: ['sending', 'sent', 'delivered'],
  failed: ['sending', 'sent'],
}

type Writer = Pick<Database, 'update' | 'select'>

export async function moveChatStatus(
  db: Pick<Database, 'update'>,
  providerMessageId: string,
  update: ChatUpdate,
): Promise<boolean> {
  const at = update.at
  const changed = await db
    .update(conversationMessages)
    .set({
      status: update.status,
      ...(update.status === 'delivered' ? { deliveredAt: at } : {}),
      ...(update.status === 'read' ? { readAt: at } : {}),
      ...(update.status === 'failed'
        ? { failedAt: at, reason: update.reason ?? 'Not delivered on WhatsApp' }
        : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(conversationMessages.channel, 'whatsapp'),
        eq(conversationMessages.providerMessageId, providerMessageId),
        eq(conversationMessages.direction, 'out'),
        inArray(conversationMessages.status, FROM[update.status]),
      ),
    )
    .returning({ id: conversationMessages.id })
  return changed.length > 0
}

export async function chatMessageKnown(db: Writer, providerMessageId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: conversationMessages.id })
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.channel, 'whatsapp'),
        eq(conversationMessages.providerMessageId, providerMessageId),
      ),
    )
    .limit(1)
  return Boolean(row)
}

// Once a send records Meta's id: the statuses that came first, in order.
export async function applyEarlyChatStatuses(
  tx: Pick<Database, 'update' | 'delete'>,
  providerMessageId: string,
) {
  const early = await tx
    .delete(guestMessageEarlyStatuses)
    .where(
      and(
        eq(guestMessageEarlyStatuses.channel, 'whatsapp'),
        eq(guestMessageEarlyStatuses.providerMessageId, providerMessageId),
      ),
    )
    .returning()
  const order: Record<string, number> = { delivered: 1, read: 2, failed: 3 }
  for (const event of early.sort((a, b) => (order[a.status] ?? 0) - (order[b.status] ?? 0))) {
    if (event.status !== 'delivered' && event.status !== 'read' && event.status !== 'failed') {
      continue
    }
    await moveChatStatus(tx, providerMessageId, {
      status: event.status,
      at: event.at,
      ...(event.reason ? { reason: event.reason } : {}),
    })
  }
}
