// D50: a guest's message the assistant never answered goes to the team. A turn can end without a
// reply and without a hand-over (the model not set up on the server, the booking site or the
// channel off, the daily limit, a lost job), which left the chat on "Assistant is answering" with
// the guest waiting for hours. Every minute (the assistant.no_reply job) a chat whose newest guest
// message has waited past the hotel's handOverAfterMinutes with no turn taken for it is handed over
// with the reason no_reply: unread for staff, a system line in the chat, and an audit event. The
// guest isn't messaged: whatever stopped the reply may stop that message too. Only chats the
// assistant is shown answering count (its add-on on, the reply window open). A booking site that
// was turned off later still hands over: that is one of the ways a reply never comes. Only guest
// messages from the last day count, so turning this on doesn't flood the team with old chats.
import { chatWindow, handoverLine } from '@vento/shared'
import { and, asc, eq, gt, isNull, lt, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { assistantSettings } from '../db/schema/assistant.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { properties } from '../db/schema/tenancy.ts'
import { loadFeatures } from '../tenancy/access.ts'
import { waitingMessage } from './reply.ts'

// The audit trail's actor for Vento's own checks.
const ACTOR = 'Vento'
const DAY = 24 * 60 * 60_000

// Chats the check looks at (exported for its ordering test): the hotel's assistant on, nobody handling the chat, not handed over,
// and the guest's message older than the hotel's time but under a day old. Oldest first, so a
// backlog over the limit hands over the longest wait first. Whether it's still unanswered is
// checked per chat, under its lock (index conversations_waiting_idx).
export async function waitingChats(db: Database, now: Date, organizationId: string | undefined) {
  return db
    .select({
      id: conversations.id,
      organizationId: conversations.organizationId,
      minutes: assistantSettings.handOverAfterMinutes,
    })
    .from(conversations)
    .innerJoin(
      assistantSettings,
      and(
        eq(assistantSettings.organizationId, conversations.organizationId),
        eq(assistantSettings.propertyId, conversations.propertyId),
        eq(assistantSettings.on, true),
      ),
    )
    .where(
      and(
        organizationId ? eq(conversations.organizationId, organizationId) : undefined,
        isNull(conversations.handlerMemberId),
        isNull(conversations.assistantHandedOverAt),
        eq(conversations.lastDirection, 'in'),
        lt(
          conversations.lastInboundAt,
          sql`${now.toISOString()}::timestamptz - make_interval(mins => ${assistantSettings.handOverAfterMinutes})`,
        ),
        gt(conversations.lastInboundAt, new Date(now.getTime() - DAY)),
      ),
    )
    .orderBy(asc(conversations.lastInboundAt))
    .limit(200)
}

// Hands one chat over if its newest guest message is still waiting; true when it did.
async function handOver(db: Database, conversationId: string, minutes: number, now: Date) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .for('update')
    if (!row || row.handlerMemberId || row.assistantHandedOverAt || !row.lastInboundAt) return false
    // Given back to the assistant after the guest wrote: it has the hotel's full time from then.
    const since = Math.max(row.lastInboundAt.getTime(), row.assistantGivenBackAt?.getTime() ?? 0)
    if (now.getTime() - since < minutes * 60_000) return false
    // Where the assistant wouldn't answer, the chat isn't its to hand over (reply.ts).
    if (chatWindow(row.channel, row.lastInboundAt, now) !== 'open') return false
    const waiting = await waitingMessage(tx, row)
    if (!waiting) return false
    await tx.insert(conversationMessages).values({
      organizationId: row.organizationId,
      propertyId: row.propertyId,
      conversationId: row.id,
      channel: row.channel,
      direction: 'system',
      kind: 'system',
      body: handoverLine(['no_reply']),
      status: 'received',
      at: now,
    })
    await tx
      .update(conversations)
      .set({
        assistantHandedOverAt: now,
        assistantReasons: ['no_reply'],
        unread: row.unread > 0 ? row.unread : 1,
        updatedAt: now,
      })
      .where(eq(conversations.id, row.id))
    const [hotel] = await tx
      .select({ businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.id, row.propertyId))
    await recordSystemAudit(
      tx,
      row.organizationId,
      {
        action: 'conversation.handed_over_no_reply',
        entityType: 'conversation',
        entityId: row.id,
        propertyId: row.propertyId,
        businessDate: hotel?.businessDate ?? null,
        before: { handedOver: null },
        after: { handedOver: ['no_reply'], waitedMinutes: minutes, messageId: waiting.id },
      },
      ACTOR,
    )
    return true
  })
}

// The job: every chat past its hotel's time, handed over. Returns how many. Tests pass their own
// clock and group (other suites share the test database).
export async function handOverUnanswered(
  db: Database,
  options: { now?: Date; organizationId?: string; allFeatures?: boolean | undefined } = {},
): Promise<number> {
  const now = options.now ?? new Date()
  // The add-on's own switch, once per group: while it's off the hotel's chats stay with people.
  const assistantOn = new Map<string, boolean>()
  let handed = 0
  for (const chat of await waitingChats(db, now, options.organizationId)) {
    let on = assistantOn.get(chat.organizationId)
    if (on === undefined) {
      const features = await loadFeatures(db, chat.organizationId, options.allFeatures ?? false)
      on = features.includes('booking_assistant')
      assistantOn.set(chat.organizationId, on)
    }
    if (on && (await handOver(db, chat.id, chat.minutes, now))) handed++
  }
  return handed
}
