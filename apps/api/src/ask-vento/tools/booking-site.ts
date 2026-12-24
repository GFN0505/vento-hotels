// Booking site (brick 1g, the `bookingSite` part of room_figures): room nights and room revenue from
// the hotel's own booking site on the closed days of a period, against every channel, from the same
// day closes and channel sums as Analytics; and, for reservation readers, the bookings made on the
// site in the period against all bookings made. Vento doesn't count visits to the booking site, so
// there is no conversion rate: the output says so rather than leaving the model to guess one.
import { dec, RESERVATION_READERS, toAmount } from '@vento/shared'
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import { sumDays } from '../../analytics/days.ts'
import { channelsOf, daysIn } from '../../analytics/overview.ts'
import { requireAnalytics } from '../../analytics/view.ts'
import { reservations } from '../../db/schema/reservations.ts'
import { naira } from '../figures.ts'
import type { Period, Scope } from '../scope.ts'
import { ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { allows, guard, linkTo } from './common.ts'

export const NO_VISITS =
  "Vento doesn't count visits to the booking site, so there is no conversion rate. Don't estimate one."

const SITE = 'booking_engine|'

const share = (part: ReturnType<typeof dec>, whole: ReturnType<typeof dec>) =>
  whole.isZero() ? null : `${part.div(whole).times(100).toFixed(1)}%`

async function bookingsMade(ctx: ToolContext, ids: string[], period: Period) {
  const [row] = await ctx.db
    .select({
      all: sql<number>`count(*)::int`,
      site: sql<number>`count(*) filter (where ${reservations.source} = 'booking_engine')::int`,
      siteCancelled: sql<number>`count(*) filter (where ${reservations.source} = 'booking_engine' and ${reservations.status} = 'cancelled')::int`,
    })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, ctx.access.organizationId),
        inArray(reservations.propertyId, ids),
        gte(reservations.bookedOnBusinessDate, period.from),
        lte(reservations.bookedOnBusinessDate, period.to),
        sql`${reservations.source} <> 'imported'`,
      ),
    )
  return row ?? { all: 0, site: 0, siteCancelled: 0 }
}

export async function bookingSitePerformance(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  if (!ctx.access.features.includes('booking_engine')) {
    throw new ScopeProblem("You don't have the booking site in Vento.")
  }
  guard(ctx.access, 'Analytics', requireAnalytics)
  const live = scope.hotels.filter((h) => h.live).map((h) => h.id)
  const seesBookings = allows(ctx.access, RESERVATION_READERS)
  const [days, made] = await Promise.all([
    daysIn(ctx.db, ctx.access.organizationId, live, period),
    seesBookings && scope.hotels.length
      ? bookingsMade(
          ctx,
          scope.hotels.map((h) => h.id),
          period,
        )
      : { all: 0, site: 0, siteCancelled: 0 },
  ])
  const sum = sumDays(days)
  const site = [...sum.channels.entries()]
    .filter(([key]) => key.startsWith(SITE))
    .reduce(
      (acc, [, c]) => ({ nights: acc.nights + c.nights, revenue: acc.revenue.plus(c.roomRevenue) }),
      { nights: 0, revenue: dec('0') },
    )
  const allNights = [...sum.channels.values()].reduce((n, c) => n + c.nights, 0)
  const allRevenue = [...sum.channels.values()].reduce((s, c) => s.plus(c.roomRevenue), dec('0'))
  return {
    output: {
      hotels: scope.name,
      dates: period.label,
      closedDays: sum.days,
      bookingSite: {
        roomNights: site.nights,
        roomRevenue: naira(toAmount(site.revenue)),
        averageRoomPrice: site.nights ? naira(toAmount(site.revenue.div(site.nights))) : null,
        shareOfRoomNights: allNights
          ? `${dec(String(site.nights)).div(allNights).times(100).toFixed(1)}%`
          : null,
        shareOfRoomRevenue: share(site.revenue, allRevenue),
      },
      everyChannel: channelsOf(sum, null).map((c) => ({
        channel: c.label,
        roomNights: c.nights,
        roomRevenue: naira(c.roomRevenue),
        sharePercent: c.share === null ? null : `${c.share}%`,
      })),
      bookingsMade: seesBookings
        ? {
            onTheSite: made.site,
            siteBookingsSinceCancelled: made.siteCancelled,
            allChannels: made.all,
          }
        : "You don't have access to reservations.",
      visits: null,
      note: NO_VISITS,
    },
    links: [linkTo('Open Booking site', '/rates/booking-site', scope)],
    empty: site.nights === 0 && made.site === 0,
  }
}
