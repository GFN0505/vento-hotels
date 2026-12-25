// Let the assistant answer (spec: "Hand-over"): someone who answers chats gives a chat back to the
// booking assistant. It clears the chat's handler and the assistant's hand-over in one change,
// audited as conversation.handed_back_to_assistant; the assistant then answers the guest's next
// message, and the one still waiting, if any (the no-reply check counts from now, so it has the
// hotel's full time to answer). Only while the hotel's assistant is on and the 24-hour window is open: outside
// it the assistant can't write, and the chat would sit with nobody (round 3 N13).
import { ORPCError } from '@orpc/server'
import {
  type ChatWindow,
  type Conversation,
  type ConversationChannel,
  chatWindow,
  conversationIdSchema,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { conversations } from '../db/schema/inbox.ts'
import { properties } from '../db/schema/tenancy.ts'
import { conversationOf, type InboxDeps, requireInbox } from '../inbox/context.ts'
import { conversationView, memberName } from '../inbox/view.ts'
import { INSTAGRAM_CLOSED } from '../providers/instagram.ts'
import { type Access, requireFeature } from '../tenancy/access.ts'
import { askAssistant } from './ask.ts'
import { assistantOf } from './context.ts'

// Why the assistant can't write in this chat now.
function outsideWindow(channel: ConversationChannel, window: ChatWindow): string {
  if (channel === 'whatsapp') {
    return "Outside WhatsApp's 24-hour window, so the assistant can't answer. Send the follow-up template instead."
  }
  return window === 'closed'
    ? INSTAGRAM_CLOSED
    : "The assistant can only answer within 24 hours of the guest's last message. Reply to this chat yourself."
}

export async function letAssistantAnswer(
  deps: InboxDeps,
  access: Access,
  input: { conversationId: string },
): Promise<Conversation> {
  requireInbox(access)
  // The booking assistant is its own paid switch: off, a chat can't be handed back to it.
  requireFeature(access, 'booking_assistant')
  const ask = conversationIdSchema.parse(input)
  await deps.db.transaction(async (tx) => {
    const row = await conversationOf(tx, access, ask.conversationId, { lock: true })
    const settings = await assistantOf(tx, row.organizationId, row.propertyId)
    if (!settings.on) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'The assistant is off at this hotel. A GM can turn it on in Rates & channels.',
        data: { code: 'ASSISTANT_OFF' },
      })
    }
    const window = chatWindow(row.channel, row.lastInboundAt, new Date())
    if (window !== 'open') {
      throw new ORPCError('BAD_REQUEST', {
        message: outsideWindow(row.channel, window),
        data: { code: 'WINDOW_CLOSED' },
      })
    }
    if (!row.handlerMemberId && !row.assistantHandedOverAt) return
    await tx
      .update(conversations)
      .set({
        handlerMemberId: null,
        assistantHandedOverAt: null,
        assistantReasons: null,
        assistantGivenBackAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, row.id))
    const [hotel] = await tx
      .select({ businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.id, row.propertyId))
    await recordAudit(tx, access, {
      action: 'conversation.handed_back_to_assistant',
      entityType: 'conversation',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: hotel?.businessDate ?? null,
      before: {
        handler: row.handlerMemberId
          ? { memberId: row.handlerMemberId, name: await memberName(tx, row.handlerMemberId) }
          : null,
        handedOver: row.assistantReasons ?? null,
      },
      after: { handler: null, handedOver: null },
    })
  })
  askAssistant(deps.queue, [ask.conversationId])
  return conversationView(deps.db, access, ask.conversationId)
}
