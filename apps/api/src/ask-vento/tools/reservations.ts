// Reservations (spec: "More lookups"): new bookings, cancellations and no-shows in a period by
// channel, average stay and lead time, read from the reservations the Reservations page lists. By
// business date (booked on, ended on). Counts only: no guest, no notes, no end reasons.
import { RESERVATION_READERS } from '@vento/shared'
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import { reservations } from '../../db/schema/reservations.ts'
import type { Period, Scope } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { gate, linkTo } from './common.ts'

const n = sql<number>`count(*)::int`

export async function reservationsSummary(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  gate(ctx.access, { area: 'reservations', feature: 'front_desk', readers: RESERVATION_READERS })
  const ids = scope.hotels.map((h) => h.id)
  if (ids.length === 0) return { output: { hotels: scope.name, dates: period.label }, links: [] }
  const mine = and(
    eq(reservations.organizationId, ctx.access.organizationId),
    inArray(reservations.propertyId, ids),
  )
  const booked = and(
    mine,
    gte(reservations.bookedOnBusinessDate, period.from),
    lte(reservations.bookedOnBusinessDate, period.to),
    // Brought from the old system: not a booking made in the period.
    sql`${reservations.source} <> 'imported'`,
  )
  const [bySource, [made], ended] = await Promise.all([
    ctx.db
      .select({ channel: reservations.source, bookings: n })
      .from(reservations)
      .where(booked)
      .groupBy(reservations.source),
    ctx.db
      .select({
        bookings: n,
        averageNights: sql<
          string | null
        >`round(avg(${reservations.departure} - ${reservations.arrival}), 1)::text`,
        averageLeadDays: sql<
          string | null
        >`round(avg(${reservations.arrival} - ${reservations.bookedOnBusinessDate}), 1)::text`,
      })
      .from(reservations)
      .where(booked),
    ctx.db
      .select({ status: reservations.status, channel: reservations.source, count: n })
      .from(reservations)
      .where(
        and(
          mine,
          inArray(reservations.status, ['cancelled', 'no_show']),
          gte(reservations.endedOnBusinessDate, period.from),
          lte(reservations.endedOnBusinessDate, period.to),
        ),
      )
      .groupBy(reservations.status, reservations.source),
  ])
  const total = (status: string) =>
    ended.filter((e) => e.status === status).reduce((sum, e) => sum + e.count, 0)
  return {
    output: {
      hotels: scope.name,
      dates: period.label,
      newBookings: made?.bookings ?? 0,
      newBookingsByChannel: bySource
        .sort((a, b) => b.bookings - a.bookings)
        .map((s) => ({ channel: s.channel, bookings: s.bookings })),
      averageStayNights: made?.averageNights ?? null,
      averageLeadTimeDays: made?.averageLeadDays ?? null,
      cancellations: total('cancelled'),
      noShows: total('no_show'),
      cancellationsAndNoShowsByChannel: ended.map((e) => ({
        kind: e.status === 'cancelled' ? 'cancellation' : 'no-show',
        channel: e.channel,
        count: e.count,
      })),
    },
    links: [linkTo('Open Reservations', '/reservations', scope, { view: 'all' })],
  }
}
