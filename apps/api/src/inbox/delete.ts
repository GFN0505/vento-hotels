// Retention and deletion (spec: NDPA). Delete chat, on a guest's request, needs a reason and
// removes the conversation and every message at once; only the audit event stays, with the phone
// masked and no message text. The daily job deletes conversations whose last message is over 12
// months old (wall-clock time, not the business date) and logs counts only.
import { type DeleteChatInput, deleteChatSchema, INBOX_RULES, maskPhone } from '@vento/shared'
import { count, eq, inArray, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { properties } from '../db/schema/tenancy.ts'
import { logger } from '../observability/log.ts'
import type { Access } from '../tenancy/access.ts'
import { conversationOf, type InboxDeps, requireInboxSetup } from './context.ts'

export async function deleteConversation(
  deps: InboxDeps,
  access: Access,
  input: DeleteChatInput,
): Promise<{ deleted: true }> {
  requireInboxSetup(access)
  const ask = deleteChatSchema.parse(input)
  await deps.db.transaction(async (tx) => {
    const row = await conversationOf(tx, access, ask.conversationId, { lock: true })
    const [messages] = await tx
      .select({ n: count() })
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, row.id))
    const [hotel] = await tx
      .select({ name: properties.name, businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.id, row.propertyId))
    await tx.delete(conversations).where(eq(conversations.id, row.id))
    await recordAudit(tx, access, {
      action: 'conversation.deleted',
      entityType: 'conversation',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: hotel?.businessDate ?? null,
      reason: ask.reason,
      before: {
        channel: row.channel,
        phone: maskPhone(row.guestPhone),
        hotel: hotel?.name ?? null,
        messages: messages?.n ?? 0,
      },
      after: null,
    })
  })
  return { deleted: true }
}

const BATCH = 500

// inbox.retention: idempotent, in batches; a run that stops halfway finishes at the next.
export async function deleteOldConversations(
  db: Pick<Database, 'execute' | 'delete'>,
  now = new Date(),
): Promise<number> {
  let deleted = 0
  for (;;) {
    const { rows } = await db.execute<{ id: string }>(sql`
      select id from conversations
      where last_message_at < ${now}::timestamptz - make_interval(months => ${sql.raw(String(INBOX_RULES.retentionMonths))})
      order by last_message_at
      limit ${BATCH}`)
    if (rows.length === 0) break
    const gone = await db
      .delete(conversations)
      .where(
        inArray(
          conversations.id,
          rows.map((r) => r.id),
        ),
      )
      .returning({ id: conversations.id })
    deleted += gone.length
    if (rows.length < BATCH) break
  }
  if (deleted) logger.info({ deleted }, 'Old guest chats deleted')
  return deleted
}
