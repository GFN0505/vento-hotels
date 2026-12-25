// Guest inbox (Stage 4 bricks 6 and 7): WhatsApp and Instagram chats per
// hotel, answered by people with Answer guest chats (inbox.answer); quick replies and Delete chat
// with Set up guest messages. Behind the booking_engine switch. Inbound messages and delivery
// statuses arrive through brick 3's signed WhatsApp webhook and brick 7's Instagram one, outside
// /rpc.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import {
  assignChatSchema,
  assigneeSchema,
  conversationIdSchema,
  conversationSchema,
  deleteChatSchema,
  deleteQuickReplySchema,
  demoChatPaySchema,
  demoMessageSchema,
  inboxHotelsInputSchema,
  inboxListInputSchema,
  inboxListSchema,
  inboxUnreadSchema,
  quickRepliesInputSchema,
  quickRepliesSchema,
  retryChatSchema,
  saveDetailsListSchema,
  saveQuickReplySchema,
  sendBookingSchema,
  sendChatSchema,
  sendDetailsListSchema,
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
    // Brick 8: Let the assistant answer: clears the handler and the assistant's hand-over.
    letAssistantAnswer: oc.input(conversationIdSchema).output(conversationSchema),
    assign: oc.input(assignChatSchema).output(conversationSchema),
    assignees: oc.input(conversationIdSchema).output(z.array(assigneeSchema)),
    delete: oc.input(deleteChatSchema).output(z.object({ deleted: z.literal(true) })),
    quickReplies: oc.input(quickRepliesInputSchema).output(quickRepliesSchema),
    saveQuickReply: oc.input(saveQuickReplySchema).output(quickRepliesSchema),
    deleteQuickReply: oc.input(deleteQuickReplySchema).output(quickRepliesSchema),
    // Local and test servers only: a guest message through the same ingest as Meta's webhook.
    demoMessage: oc.input(demoMessageSchema).output(z.object({ conversationId: z.uuidv7() })),
    // Stage 6: book from a chat. The details list (one click), its text (Set up guest messages),
    // and a booking from the chat sent back with its payment link and transfer details.
    sendDetailsList: oc.input(sendDetailsListSchema).output(conversationSchema),
    saveDetailsList: oc.input(saveDetailsListSchema).output(quickRepliesSchema),
    sendBooking: oc.input(sendBookingSchema).output(conversationSchema),
    demoChatPay: oc.input(demoChatPaySchema).output(conversationSchema),
  },
}
