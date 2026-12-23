// New reservation from a chat (spec: "New reservation from a chat"): the booking goes through the
// booking service as any desk booking, with the chat's channel as its source (WhatsApp, or Instagram
// from brick 7) and the conversation's id. In the same
// transaction the chat gets a system line "Booked VI-2612-0041" linking to it, and a chat with no
// profile is linked to the booking's guest (a new guest made in the sheet included).
import { ORPCError } from '@orpc/server'
import { CONVERSATION_CHANNEL_LABELS, normalizePhone } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import type { Tx } from '../reservations/context.ts'
import { type Access, requirePermission } from '../tenancy/access.ts'
import { ANSWER_ONLY, chatNotFound, conversationOf } from './context.ts'

// The chat's own number, for a guest booked from it (fix brief D45): the device only ever has it
// masked, so the server copies it from the conversation. The same checks as the chat's "Booked"
// line: the module, `inbox.answer`, the chat in the member's group and hotels, at the booking's
// hotel.
export async function chatGuestPhone(
  tx: Tx,
  access: Access,
  chat: { conversationId: string; propertyId: string },
): Promise<string | null> {
  if (!access.features.includes('booking_engine')) throw chatNotFound()
  requirePermission(access, 'inbox.answer', ANSWER_ONLY)
  const row = await conversationOf(tx, access, chat.conversationId)
  if (row.propertyId !== chat.propertyId) throw chatNotFound()
  return row.guestPhone
}

export async function linkBookingToChat(
  tx: Tx,
  access: Access,
  booking: {
    conversationId: string
    propertyId: string
    source: string
    reservationId: string
    number: string
    guestId: string
  },
): Promise<void> {
  if (!access.features.includes('booking_engine')) throw chatNotFound()
  // Booking from a chat is answering it: the reservation permission alone isn't enough.
  requirePermission(access, 'inbox.answer', ANSWER_ONLY)
  const row = await conversationOf(tx, access, booking.conversationId, { lock: true })
  if (booking.source !== row.channel) {
    const label = CONVERSATION_CHANNEL_LABELS[row.channel]
    throw new ORPCError('BAD_REQUEST', {
      message: `A booking from ${label === 'Instagram' ? 'an' : 'a'} ${label} chat has the source ${label}.`,
      data: { field: 'source' },
    })
  }
  // A chat at another hotel isn't this booking's.
  if (row.propertyId !== booking.propertyId) throw chatNotFound()
  if (!row.guestId) {
    await tx
      .update(conversations)
      .set({ guestId: booking.guestId, updatedAt: new Date() })
      .where(eq(conversations.id, row.id))
  }
  await tx.insert(conversationMessages).values({
    organizationId: row.organizationId,
    propertyId: row.propertyId,
    conversationId: row.id,
    channel: row.channel,
    direction: 'system',
    kind: 'system',
    body: `Booked ${booking.number}`,
    status: 'received',
    sentByMemberId: access.memberId || null,
    sentByName: access.userName,
    reservationId: booking.reservationId,
  })
}

// Stage 4 brick 8: the booking assistant's link carries the chat's reference. A booking made on the
// site from it gets the chat's channel as its source and the same "Booked" line in the chat, from
// the site (no member). Only a chat at the booking's hotel, in its group; an unknown reference is
// ignored. Returns the chat's channel, or null.
export async function chatForSiteRef(
  tx: Tx,
  booking: { organizationId: string; propertyId: string; ref: string },
): Promise<{ id: string; channel: 'whatsapp' | 'instagram' } | null> {
  const [row] = await tx
    .select({ id: conversations.id, channel: conversations.channel })
    .from(conversations)
    .where(
      and(
        eq(conversations.organizationId, booking.organizationId),
        eq(conversations.propertyId, booking.propertyId),
        eq(conversations.siteRef, booking.ref),
      ),
    )
    .for('update')
  return row ?? null
}

export async function linkSiteBookingToChat(
  tx: Tx,
  chat: { id: string },
  booking: { reservationId: string; number: string; guestId: string; phone: string | undefined },
): Promise<void> {
  const [row] = await tx.select().from(conversations).where(eq(conversations.id, chat.id))
  if (!row) return
  // Whoever holds the link can book with any name: the chat takes the booking's guest only when
  // the booking's phone is the chat's own WhatsApp number. Instagram has no number: never.
  const samePhone =
    row.channel === 'whatsapp' &&
    row.guestPhone !== null &&
    booking.phone !== undefined &&
    normalizePhone(booking.phone) === row.guestPhone
  if (!row.guestId && samePhone) {
    await tx
      .update(conversations)
      .set({ guestId: booking.guestId, updatedAt: new Date() })
      .where(eq(conversations.id, row.id))
  }
  await tx.insert(conversationMessages).values({
    organizationId: row.organizationId,
    propertyId: row.propertyId,
    conversationId: row.id,
    channel: row.channel,
    direction: 'system',
    kind: 'system',
    body: `Booked ${booking.number}`,
    status: 'received',
    sentByName: 'Booking site',
    reservationId: booking.reservationId,
  })
}
