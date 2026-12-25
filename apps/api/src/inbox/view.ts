// What an open chat shows (spec: flow 2): the guest's profile if their number matched one (name,
// past stays) or "New guest", who is handling it, the newest messages with their statuses, whether
// free text is still allowed (24 hours after the guest's last message) and the hotel's follow-up
// template. A handler who has lost the hotel reads as nobody. Instagram chats (brick 7) show the
// guest's @username instead of a number, and their own window (7 days, tagged after 24 hours).
import {
  type ChatWindow,
  type Conversation,
  type ConversationChannel,
  chatWindow,
  chatWindowEnds,
  FOLLOW_UP_TEMPLATE,
  INBOX_RULES,
  INSTAGRAM_GUEST,
  maskEmail,
  maskPhone,
} from '@vento/shared'
import { and, count, desc, eq, max, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { assistantSettings } from '../db/schema/assistant.ts'
import { members, users } from '../db/schema/auth.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { guests, reservations } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { type Access, can } from '../tenancy/access.ts'
import { type ConversationRowDb, canSetUpInbox, conversationOf } from './context.ts'
import { payLinksAt, waitingPayLink } from './pay-link.ts'

type Reader = Pick<Database, 'select'>

// The handler, if they still work at the conversation's hotel (members of the same group only).
export const handlerValid = sql<boolean>`exists (
  select 1 from members m
  where m.id = ${conversations.handlerMemberId}
    and m.organization_id = ${conversations.organizationId}
    and (m.all_properties or m.role in ('owner', 'group_admin')
      or exists (select 1 from member_properties mp
        where mp.member_id = m.id and mp.property_id = ${conversations.propertyId})))`

export const handlerName = sql<string | null>`case when ${handlerValid} then (
  select u.name from members m join users u on u.id = m.user_id
  where m.id = ${conversations.handlerMemberId}) end`

// The profile's name, else the name the guest set on the channel, else (Instagram) their @username
// or "Instagram guest", (WhatsApp) their masked number.
export const guestDisplayName = (row: {
  channel: ConversationChannel
  firstName: string | null
  lastName: string | null
  whatsappName: string | null
  instagramName: string | null
  instagramUsername: string | null
  guestPhone: string | null
}) => {
  if (row.firstName && row.lastName) return `${row.firstName} ${row.lastName}`
  if (row.channel === 'instagram') {
    return (
      row.instagramName || (row.instagramUsername ? `@${row.instagramUsername}` : INSTAGRAM_GUEST)
    )
  }
  return row.whatsappName || (row.guestPhone ? maskPhone(row.guestPhone) : '')
}

// Brick 8: whether the hotel's assistant answers this chat, or handed it over. It writes only while
// the 24-hour window is open (round 3 N13): outside it nobody is answering until the guest writes.
function assistantState(
  row: ConversationRowDb,
  on: boolean,
  window: ChatWindow,
): Conversation['assistant'] {
  // Silenced by the assistant's own hand-over (with its reasons) or by a person taking the chat.
  const handedOver =
    row.assistantHandedOverAt && row.assistantReasons?.length
      ? { reasons: row.assistantReasons, at: row.assistantHandedOverAt.toISOString() }
      : null
  return {
    on,
    answering: on && window === 'open' && !row.assistantHandedOverAt && !row.handlerMemberId,
    handedOver,
  }
}

async function profileOf(db: Reader, organizationId: string, guestId: string | null) {
  if (!guestId) return null
  const [guest] = await db
    .select({
      id: guests.id,
      title: guests.title,
      firstName: guests.firstName,
      lastName: guests.lastName,
      phone: guests.phone,
      email: guests.email,
      nationality: guests.nationality,
      blacklisted: guests.blacklisted,
      blacklistReason: guests.blacklistReason,
    })
    .from(guests)
    .where(and(eq(guests.organizationId, organizationId), eq(guests.id, guestId)))
  if (!guest) return null
  const [past] = await db
    .select({ stays: count(), lastStay: max(reservations.departure) })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, organizationId),
        eq(reservations.guestId, guest.id),
        eq(reservations.status, 'checked_out'),
      ),
    )
  return {
    id: guest.id,
    title: guest.title,
    firstName: guest.firstName,
    lastName: guest.lastName,
    maskedPhone: guest.phone ? maskPhone(guest.phone) : null,
    maskedEmail: guest.email ? maskEmail(guest.email) : null,
    nationality: guest.nationality,
    stays: past?.stays ?? 0,
    lastStay: past?.lastStay ?? null,
    blacklistReason: guest.blacklisted ? guest.blacklistReason : null,
  }
}

async function messagesOf(db: Reader, conversationId: string) {
  const rows = await db
    .select({
      id: conversationMessages.id,
      direction: conversationMessages.direction,
      kind: conversationMessages.kind,
      body: conversationMessages.body,
      status: conversationMessages.status,
      reason: conversationMessages.reason,
      at: conversationMessages.at,
      by: conversationMessages.sentByName,
      byAssistant: conversationMessages.byAssistant,
      reservationId: conversationMessages.reservationId,
      reservationNumber: reservations.number,
    })
    .from(conversationMessages)
    .leftJoin(reservations, eq(reservations.id, conversationMessages.reservationId))
    .where(eq(conversationMessages.conversationId, conversationId))
    .orderBy(desc(conversationMessages.at), desc(conversationMessages.id))
    .limit(INBOX_RULES.messagesShown)
  const [total] = await db
    .select({ n: count() })
    .from(conversationMessages)
    .where(eq(conversationMessages.conversationId, conversationId))
  return {
    earlier: Math.max(0, (total?.n ?? 0) - rows.length),
    messages: rows.reverse().map((m) => ({
      id: m.id,
      direction: m.direction,
      kind: m.kind,
      text: m.body,
      status: m.status,
      reason: m.reason,
      at: m.at.toISOString(),
      by: m.by,
      assistant: m.byAssistant,
      reservation:
        m.reservationId && m.reservationNumber
          ? { id: m.reservationId, number: m.reservationNumber }
          : null,
    })),
  }
}

export async function conversationView(
  db: Reader,
  access: Access,
  conversationId: string,
  now = new Date(),
): Promise<Conversation> {
  const row: ConversationRowDb = await conversationOf(db, access, conversationId)
  const [extra] = await db
    .select({
      hotelName: properties.name,
      handlerName,
      followUpName: guestMessageSettings.whatsappFollowUpTemplate,
      followUpStatus: guestMessageSettings.whatsappFollowUpStatus,
      whatsappStatus: guestMessageSettings.whatsappStatus,
      instagramStatus: guestMessageSettings.instagramStatus,
      assistantOn: assistantSettings.on,
      entityId: properties.entityId,
      liveSince: properties.liveSince,
    })
    .from(conversations)
    .innerJoin(properties, eq(properties.id, conversations.propertyId))
    .leftJoin(guestMessageSettings, eq(guestMessageSettings.propertyId, conversations.propertyId))
    .leftJoin(assistantSettings, eq(assistantSettings.propertyId, conversations.propertyId))
    .where(eq(conversations.id, row.id))
  const [guest, { messages, earlier }, payLinks, demoPayLink] = await Promise.all([
    profileOf(db, access.organizationId, row.guestId),
    messagesOf(db, row.id),
    extra ? payLinksAt(db, row.organizationId, extra) : false,
    waitingPayLink(db, row.id).then((link) => link?.provider === 'demo'),
  ])
  const state = chatWindow(row.channel, row.lastInboundAt, now)
  const closesAt = chatWindowEnds(row.channel, row.lastInboundAt, now)
  return {
    id: row.id,
    propertyId: row.propertyId,
    hotelName: extra?.hotelName ?? '',
    channel: row.channel,
    maskedPhone: row.guestPhone ? maskPhone(row.guestPhone) : null,
    whatsappName: row.whatsappName ?? row.instagramName,
    instagramUsername: row.instagramUsername,
    guestName: guestDisplayName({
      ...row,
      firstName: guest?.firstName ?? null,
      lastName: guest?.lastName ?? null,
    }),
    guest,
    handler:
      row.handlerMemberId && extra?.handlerName
        ? { memberId: row.handlerMemberId, name: extra.handlerName }
        : null,
    window: {
      open: state === 'open' || state === 'human_agent',
      state,
      closesAt: closesAt?.toISOString() ?? null,
    },
    followUp: {
      name: extra?.followUpName ?? FOLLOW_UP_TEMPLATE.name,
      status: extra?.followUpStatus ?? 'not_set_up',
    },
    connected:
      (row.channel === 'instagram' ? extra?.instagramStatus : extra?.whatsappStatus) ===
      'connected',
    // Off with its switch (a paid add-on), whatever the hotel saved earlier.
    assistant: assistantState(
      row,
      access.features.includes('booking_assistant') && (extra?.assistantOn ?? false),
      state,
    ),
    messages,
    earlier,
    canDelete: canSetUpInbox(access),
    canBook: can(access, 'reservation.manage') && access.features.includes('front_desk'),
    payLinks,
    demoPayLink,
  }
}

// The handler's display name for audit events ("Tunde Bello").
export async function memberName(db: Reader, memberId: string | null): Promise<string | null> {
  if (!memberId) return null
  const [row] = await db
    .select({ name: users.name })
    .from(users)
    .innerJoin(members, eq(members.userId, users.id))
    .where(eq(members.id, memberId))
  return row?.name ?? null
}
