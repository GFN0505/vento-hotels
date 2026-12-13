// Who may use the guest inbox (Stage 4 brick 6): Answer guest chats (inbox.answer) reads and
// answers, takes over, hands back and assigns; Set up guest messages (brick 3) edits quick replies
// and deletes a chat. Everything sits behind the booking_engine switch (decision 0021) and inside
// the member's hotels. What the inbox needs from the server is brick 3's messaging settings.
import { ORPCError } from '@orpc/server'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { conversations } from '../db/schema/inbox.ts'
import type { MessagingSettings } from '../guest-messages/context.ts'
import type { JobQueue } from '../jobs/queue.ts'
import {
  type Access,
  can,
  requireFeature,
  requirePermission,
  scopeToProperties,
} from '../tenancy/access.ts'

export type InboxDeps = {
  db: Database
  messages: MessagingSettings
  // Stage 4 brick 8: a guest's message queues the booking assistant's turn.
  queue?: JobQueue | undefined
}
type Reader = Pick<Database, 'select'>

export const ANSWER_ONLY = "You don't have access to guest chats. Ask your GM."
export const SETUP_ONLY = 'Only a GM or the owner can change quick replies or delete a chat.'

export function requireInbox(access: Access): void {
  requireFeature(access, 'booking_engine')
  requirePermission(access, 'inbox.answer', ANSWER_ONLY)
}

export function requireInboxSetup(access: Access): void {
  requireFeature(access, 'booking_engine')
  requirePermission(access, 'guest_messages.setup', SETUP_ONLY)
}

export const canSetUpInbox = (access: Access) => can(access, 'guest_messages.setup')

export const chatNotFound = () =>
  new ORPCError('NOT_FOUND', {
    message: "We couldn't find that chat. It may have been deleted.",
    data: { code: 'CHAT_NOT_FOUND' },
  })

// A conversation in the member's group and hotels, optionally locked for the change that follows.
// Another group's or hotel's id reads as not found.
export async function conversationOf(
  db: Reader,
  access: Access,
  conversationId: string,
  options: { lock?: boolean } = {},
) {
  const query = db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.organizationId, access.organizationId),
        scopeToProperties(access, conversations.propertyId),
      ),
    )
  const [row] = options.lock ? await query.for('update') : await query
  if (!row) throw chatNotFound()
  return row
}
export type ConversationRowDb = Awaited<ReturnType<typeof conversationOf>>
