// Guest chats waiting (brick 1g, the `guestChats` part of today_at_hotel): WhatsApp and Instagram
// chats whose last message is the guest's, so the hotel owes a reply, per hotel and channel: how
// many, how many nobody is handling, how many the booking assistant handed over, and the longest
// wait. Gated as the Guest inbox is (requireInbox: the booking_engine switch and inbox.answer).
// Counts and hours only: never a message, a preview, a name, a number or an Instagram handle.
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import { conversations } from '../../db/schema/inbox.ts'
import { requireInbox } from '../../inbox/context.ts'
import type { Scope } from '../scope.ts'
import { ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, guard, hotelLink, hoursSince } from './common.ts'

const CHANNELS = { whatsapp: 'WhatsApp', instagram: 'Instagram' } as const

export async function guestChatsWaiting(ctx: ToolContext, scope: Scope): Promise<ToolOutput> {
  if (!ctx.access.features.includes('booking_engine')) {
    throw new ScopeProblem("You don't have the guest inbox in Vento.")
  }
  guard(ctx.access, 'guest chats', requireInbox)
  const ids = scope.hotels.map((h) => h.id)
  const rows = ids.length
    ? await ctx.db
        .select({
          propertyId: conversations.propertyId,
          channel: conversations.channel,
          waiting: sql<number>`count(*)::int`,
          unassigned: sql<number>`count(*) filter (where ${conversations.handlerMemberId} is null)::int`,
          handedOver: sql<number>`count(*) filter (where ${conversations.assistantHandedOverAt} is not null)::int`,
          oldest: sql<Date>`min(${conversations.lastInboundAt})`,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, ctx.access.organizationId),
            inArray(conversations.propertyId, ids),
            // The guest wrote last: nobody (person or assistant) has answered yet.
            eq(conversations.lastDirection, 'in'),
            isNotNull(conversations.lastInboundAt),
          ),
        )
        .groupBy(conversations.propertyId, conversations.channel)
    : []
  const now = new Date()
  const hotels = capped(
    scope.hotels.map((h) => {
      const mine = rows.filter((r) => r.propertyId === h.id)
      const oldest = mine
        .map((r) => new Date(r.oldest))
        .sort((a, b) => a.getTime() - b.getTime())[0]
      return {
        hotel: h.name,
        waitingForReply: mine.reduce((sum, r) => sum + r.waiting, 0),
        byChannel: mine.map((r) => ({
          channel: CHANNELS[r.channel],
          waiting: r.waiting,
          nobodyHandling: r.unassigned,
          handedOverByAssistant: r.handedOver,
        })),
        longestWaitHours: oldest ? hoursSince(oldest, now) : null,
      }
    }),
  )
  const withChats = [...new Set(rows.map((r) => r.propertyId))]
  return {
    output: { hotels: hotels.items, moreHotels: hotels.more },
    links: hotelLink('Open Guest inbox', '/inbox', scope, {}, withChats),
    empty: withChats.length === 0,
  }
}
