// The demo's guest inbox (spec: docs/specs/stage-4-whatsapp-inbox.md, "Demo seed"), at Kora
// Victoria Island on Demo WhatsApp: the follow-up template approved, the five default quick
// replies, and two chats. Ada Okafor's, just in, unread and unassigned, asking about 20–22 Dec
// from a number no profile has ("New guest", for New reservation from the chat). Mr Mensah's on
// his +233 number (linked to his profile), taken over by Chiamaka, with her reply read and, a day
// later, the follow-up template delivered (outside WhatsApp's 24 hours). Made-up people and numbers.
import { FOLLOW_UP_TEMPLATE, fillQuickReply } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { type Actor, recordAudit } from '../audit/record.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { guests } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedQuickReplies } from '../inbox/quick-replies.ts'
import type { Tx } from '../reservations/context.ts'

type Context = {
  organizationId: string
  vi: string
  // Chiamaka Eze, front desk at Victoria Island: she handles Mr Mensah's chat.
  chiamaka: Actor
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const ADA_PHONE = '+2348095510423'
const MENSAH_PHONE = '+233244123456'

export async function seedWhatsAppInbox(tx: Tx, context: Context): Promise<string[]> {
  const { organizationId, vi } = context
  const [hotel] = await tx
    .select({ name: properties.name, businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, vi))
  if (!hotel) throw new Error('The demo needs Kora Victoria Island')
  await tx
    .update(guestMessageSettings)
    .set({ whatsappFollowUpStatus: 'approved' })
    .where(
      and(
        eq(guestMessageSettings.organizationId, organizationId),
        eq(guestMessageSettings.propertyId, vi),
      ),
    )
  await seedQuickReplies(tx, organizationId, vi)

  const now = Date.now()
  const at = (ago: number) => new Date(now - ago)
  const base = { organizationId, propertyId: vi, channel: 'whatsapp' as const }

  // Ada: two minutes ago, nobody has opened it yet.
  const adaText = 'Hi, do you have a room for 20–22 Dec? Two of us, a Deluxe if possible.'
  const [ada] = await tx
    .insert(conversations)
    .values({
      ...base,
      guestPhone: ADA_PHONE,
      whatsappName: 'Ada Okafor',
      lastMessageAt: at(2 * MINUTE),
      lastInboundAt: at(2 * MINUTE),
      lastPreview: adaText,
      lastDirection: 'in',
      unread: 1,
    })
    .returning({ id: conversations.id })
  if (!ada) throw new Error('Ada’s chat wasn’t created')
  await tx.insert(conversationMessages).values({
    organizationId,
    propertyId: vi,
    conversationId: ada.id,
    direction: 'in',
    kind: 'text',
    body: adaText,
    status: 'received',
    providerMessageId: 'wamid.demo-seed-ada-1',
    at: at(2 * MINUTE),
  })

  // Mr Mensah: his profile by his number, Chiamaka handling it.
  const [mensah] = await tx
    .select({ id: guests.id, firstName: guests.firstName })
    .from(guests)
    .where(and(eq(guests.organizationId, organizationId), eq(guests.phone, MENSAH_PHONE)))
  const followUp = fillQuickReply(FOLLOW_UP_TEMPLATE.text, {
    guest_first_name: mensah?.firstName ?? 'Daniel',
    hotel_name: hotel.name,
  })
  const [chat] = await tx
    .insert(conversations)
    .values({
      ...base,
      guestPhone: MENSAH_PHONE,
      whatsappName: 'Daniel Mensah',
      guestId: mensah?.id ?? null,
      handlerMemberId: context.chiamaka.memberId,
      lastMessageAt: at(2 * HOUR),
      lastInboundAt: at(31 * HOUR),
      lastPreview: followUp,
      lastDirection: 'out',
      unread: 0,
      lastOpenedAt: at(2 * HOUR),
    })
    .returning({ id: conversations.id })
  if (!chat) throw new Error('Mr Mensah’s chat wasn’t created')
  const by = { sentByMemberId: context.chiamaka.memberId, sentByName: context.chiamaka.userName }
  await tx.insert(conversationMessages).values([
    {
      organizationId,
      propertyId: vi,
      conversationId: chat.id,
      direction: 'in',
      kind: 'text',
      body: 'Good evening. Can you send a car to meet me at the airport when I arrive?',
      status: 'received',
      providerMessageId: 'wamid.demo-seed-mensah-1',
      at: at(31 * HOUR),
    },
    {
      organizationId,
      propertyId: vi,
      conversationId: chat.id,
      direction: 'out',
      kind: 'text',
      body: 'Good evening Mr Mensah. Yes, a driver will meet you at arrivals with a Kora sign. Please send your flight number when you have it.',
      status: 'read',
      providerMessageId: 'wamid.demo-seed-mensah-2',
      ...by,
      at: at(30 * HOUR),
      sentAt: at(30 * HOUR),
      deliveredAt: at(30 * HOUR - MINUTE),
      readAt: at(29 * HOUR),
    },
    {
      organizationId,
      propertyId: vi,
      conversationId: chat.id,
      direction: 'out',
      kind: 'template',
      body: followUp,
      status: 'delivered',
      providerMessageId: 'wamid.demo-seed-mensah-3',
      ...by,
      at: at(2 * HOUR),
      sentAt: at(2 * HOUR),
      deliveredAt: at(2 * HOUR - MINUTE),
    },
  ])
  await recordAudit(tx, context.chiamaka, {
    action: 'conversation.taken_over',
    entityType: 'conversation',
    entityId: chat.id,
    propertyId: vi,
    businessDate: hotel.businessDate,
    before: { handler: null },
    after: {
      handler: { memberId: context.chiamaka.memberId, name: context.chiamaka.userName },
    },
  })

  return [
    'Guest inbox (Kora Victoria Island): Ada Okafor’s WhatsApp, unread and unassigned, asking about 20–22 Dec; Mr Mensah’s, handled by Chiamaka, with the follow-up template sent (sign in as chiamaka@ and open Guest inbox)',
  ]
}
