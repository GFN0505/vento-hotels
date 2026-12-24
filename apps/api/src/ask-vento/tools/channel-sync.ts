// Channel sync (brick 1g, the `channelSync` part of rooms_and_prices): per hotel, the Rate calendar's
// channel line (not connected, nothing mapped, sending, up to date or failing, and the last success)
// from its own service, with the rooms and prices updates that failed or are waiting in the last 7
// days and the kind of error in plain words; and, for those who see Channels › Incoming
// (rates.edit), the OTA bookings that didn't go in by themselves. The provider's message is only
// sorted into a kind, never passed on, and a booking's guest is never read.
import { and, eq, gte, inArray, sql } from 'drizzle-orm'
import { requireChannelsEdit, requireChannelsRead } from '../../channels/context.ts'
import { channelStatus } from '../../channels/log.ts'
import { PUSH_WENT_WRONG } from '../../channels/push.ts'
import { channelEvents, channelPushes } from '../../db/schema/channels.ts'
import type { Scope } from '../scope.ts'
import { ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, guard, hotelLink, inBatches, passes } from './common.ts'

const WEEK = 7 * 24 * 60 * 60_000

const STATE = {
  off: 'not available',
  not_connected: 'no channel manager connected',
  nothing_mapped: 'connected, but no room type is mapped to a channel',
  sending: 'sending updates now',
  up_to_date: 'up to date',
  failing: 'failing: updates are not reaching the channels',
} as const

// The provider's words sorted into a kind the owner can act on (exported for its test).
export function errorKindOf(message: string | null): string | null {
  if (!message) return null
  if (message === PUSH_WENT_WRONG) return 'something went wrong inside Vento'
  // An HTTP status only where it reads as one: at the start, or after "HTTP" or "status".
  const status = /^(?:HTTP\s*)?(\d{3})\b|\b(?:HTTP|status)\s*:?\s*(\d{3})\b/i.exec(message)
  const code = status?.[1] ?? status?.[2] ?? ''
  // Mapping first: "Room type not found" or a 404 is the mapping, whatever else it says.
  if (code === '404' || /mapp|not found|room type|rate plan/i.test(message)) {
    return "a room type or rate plan isn't mapped right"
  }
  if (['401', '403'].includes(code) || /unauthori[sz]ed|forbidden|api.?key|token/i.test(message)) {
    return "the channel manager refused the hotel's API key"
  }
  if (code === '429' || /rate.?limit|too many requests/i.test(message)) {
    return 'the channel manager asked Vento to slow down'
  }
  if (
    /^5\d\d$/.test(code) ||
    /time.?out|timed out|unavailable|network|ECONN|fetch failed/i.test(message)
  ) {
    return "the channel manager couldn't be reached"
  }
  return 'the channel manager refused the update'
}

// Results an OTA booking can end on that need a person, in plain words.
const NEEDS_PERSON = {
  needs_look: 'needs a look before it can go in',
  overbooked: 'went in over the rooms left (overbooked)',
} as const

async function pushesOf(ctx: ToolContext, ids: string[], since: Date) {
  return ctx.db
    .select({
      propertyId: channelPushes.propertyId,
      status: channelPushes.status,
      count: sql<number>`count(*)::int`,
      // The latest message in each group, to sort into a kind.
      message: sql<
        string | null
      >`(array_agg(${channelPushes.message} order by ${channelPushes.updatedAt} desc))[1]`,
    })
    .from(channelPushes)
    .where(
      and(
        eq(channelPushes.organizationId, ctx.access.organizationId),
        inArray(channelPushes.propertyId, ids),
        inArray(channelPushes.status, ['queued', 'sending', 'retrying', 'failed']),
        gte(channelPushes.updatedAt, since),
      ),
    )
    .groupBy(channelPushes.propertyId, channelPushes.status)
}

async function bookingsOf(ctx: ToolContext, ids: string[], since: Date) {
  return ctx.db
    .select({
      propertyId: channelEvents.propertyId,
      result: channelEvents.result,
      count: sql<number>`count(*)::int`,
    })
    .from(channelEvents)
    .where(
      and(
        eq(channelEvents.organizationId, ctx.access.organizationId),
        inArray(channelEvents.propertyId, ids),
        inArray(channelEvents.result, ['needs_look', 'overbooked', 'pending', 'waiting']),
        gte(channelEvents.receivedAt, since),
      ),
    )
    .groupBy(channelEvents.propertyId, channelEvents.result)
}

export async function channelSync(ctx: ToolContext, scope: Scope): Promise<ToolOutput> {
  if (!ctx.access.features.includes('booking_engine')) {
    throw new ScopeProblem("You don't have the channel manager in Vento.")
  }
  guard(ctx.access, 'the channel manager', requireChannelsRead)
  const ids = scope.hotels.map((h) => h.id)
  const now = new Date()
  const since = new Date(now.getTime() - WEEK)
  const seesIncoming = passes(ctx.access, requireChannelsEdit)
  const [statuses, pushes, bookings] = await Promise.all([
    inBatches(scope.hotels, (h) => channelStatus({ db: ctx.db }, ctx.access, { propertyId: h.id })),
    ids.length ? pushesOf(ctx, ids, since) : [],
    seesIncoming && ids.length ? bookingsOf(ctx, ids, since) : [],
  ])
  const hotels = capped(
    scope.hotels.map((h, i) => {
      const status = statuses[i]
      const mine = pushes.filter((p) => p.propertyId === h.id)
      const failed = mine.find((p) => p.status === 'failed')
      const retrying = mine.find((p) => p.status === 'retrying')
      const theirs = bookings.filter((b) => b.propertyId === h.id)
      const count = (result: string) => theirs.find((b) => b.result === result)?.count ?? 0
      return {
        hotel: h.name,
        channels: status ? STATE[status.state] : null,
        lastSuccessAt: status?.lastSuccessAt ?? null,
        lastFailedAt: status?.failedAt ?? null,
        nextRetryAt: status?.retryAt ?? null,
        lastSevenDays: {
          updatesFailed: failed?.count ?? 0,
          updatesRetrying: retrying?.count ?? 0,
          updatesWaiting: mine
            .filter((p) => p.status === 'queued' || p.status === 'sending')
            .reduce((sum, p) => sum + p.count, 0),
          errorKind: errorKindOf(retrying?.message ?? failed?.message ?? null),
        },
        otaBookings: seesIncoming
          ? {
              lastSevenDays: Object.entries(NEEDS_PERSON).map(([result, words]) => ({
                result: words,
                count: count(result),
              })),
              stillArriving: count('pending') + count('waiting'),
            }
          : "You don't have access to incoming channel bookings.",
      }
    }),
  )
  const trouble = scope.hotels
    .filter(
      (h, i) => statuses[i]?.state === 'failing' || bookings.some((b) => b.propertyId === h.id),
    )
    .map((h) => h.id)
  return {
    output: { hotels: hotels.items, moreHotels: hotels.more },
    links: hotelLink('Open Channels', '/rates/channels', scope, {}, trouble),
    empty: trouble.length === 0,
  }
}
