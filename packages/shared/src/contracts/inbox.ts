// Guest inbox (Stage 4 brick 6, spec: docs/specs/stage-4-whatsapp-inbox.md): WhatsApp chats per
// hotel, answered by people with Answer guest chats (inbox.answer); quick replies and Delete chat
// with Set up guest messages. Behind the booking_engine switch. Inbound messages and delivery
// statuses arrive through brick 3's signed WhatsApp webhook, outside /rpc.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import {
  assignChatSchema,
  assigneeSchema,
  conversationIdSchema,
  conversationSchema,
  deleteChatSchema,
  deleteQuickReplySchema,
  inboxHotelsInputSchema,
  inboxListInputSchema,
  inboxListSchema,
  inboxUnreadSchema,
  quickRepliesInputSchema,
  quickRepliesSchema,
  retryChatSchema,
  saveQuickReplySchema,
  sendChatSchema,
  sendFollowUpSchema,
  takeOverSchema,
} from '../inbox.ts'

export const inboxContract = {
  inbox: {
    list: oc.input(inboxListInputSchema).output(inboxListSchema),
    unread: oc.input(inboxHotelsInputSchema).output(inboxUnreadSchema),
    // Opening a chat clears its unread count for everyone.
    open: oc.input(conversationIdSchema).output(conversationSchema),
    send: oc.input(sendChatSchema).output(conversationSchema),
    sendFollowUp: oc.input(sendFollowUpSchema).output(conversationSchema),
    retry: oc.input(retryChatSchema).output(conversationSchema),
    takeOver: oc.input(takeOverSchema).output(conversationSchema),
    handBack: oc.input(conversationIdSchema).output(conversationSchema),
    assign: oc.input(assignChatSchema).output(conversationSchema),
    assignees: oc.input(conversationIdSchema).output(z.array(assigneeSchema)),
    delete: oc.input(deleteChatSchema).output(z.object({ deleted: z.literal(true) })),
    quickReplies: oc.input(quickRepliesInputSchema).output(quickRepliesSchema),
    saveQuickReply: oc.input(saveQuickReplySchema).output(quickRepliesSchema),
    deleteQuickReply: oc.input(deleteQuickReplySchema).output(quickRepliesSchema),
    // Local and test servers only: a guest message through the same ingest as Meta's webhook.
    demoMessage: oc
      .input(z.object({ propertyId: z.uuidv7() }))
      .output(z.object({ conversationId: z.uuidv7() })),
  },
}
