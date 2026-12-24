// Ask Vento's Analytics tools: room figures, revenue by department and channel, and bookings ahead.
// Each sums the same closed days with the same maths as the Analytics page (daysIn, sumDays, kpisOf,
// departmentsOf, channelsOf, analyticsOnTheBooks), so an answer matches the screen. Money goes to
// the model already written as ₦ with two decimals: the model never adds anything up.
import { dec, formatMoney, lastYearRange, toAmount } from '@vento/shared'
import { kpisOf, sumDays } from '../analytics/days.ts'
import { analyticsOnTheBooks } from '../analytics/on-the-books.ts'
import { channelsOf, daysIn, departmentsOf } from '../analytics/overview.ts'
import type { Period, Scope } from './scope.ts'
import type { ToolContext, ToolOutput } from './tool-context.ts'

export const naira = (amount: string | null) =>
  amount === null ? null : formatMoney({ amount, currency: 'NGN' })

const percent = (value: string | null) => (value === null ? null : `${value}%`)

function analyticsLink(scope: Scope, period: Period) {
  const when = period.analytics ? `, ${period.label}` : ''
  return {
    label: `Open Analytics, ${scope.propertyId ? scope.name : 'All hotels'}${when}`,
    to: '/analytics' as const,
    search: period.analytics ? { period: period.analytics } : {},
    propertyId: scope.propertyId,
  }
}

const liveIds = (scope: Scope) => scope.hotels.filter((h) => h.live).map((h) => h.id)

async function sums(ctx: ToolContext, scope: Scope, period: Period) {
  const ids = liveIds(scope)
  const lastYear = lastYearRange(period)
  const [now, before] = await Promise.all([
    daysIn(ctx.db, ctx.access.organizationId, ids, period),
    daysIn(ctx.db, ctx.access.organizationId, ids, lastYear),
  ])
  return { now: sumDays(now), before: before.length ? sumDays(before) : null, lastYear }
}

function kpiWords(sum: ReturnType<typeof sumDays>) {
  const k = kpisOf(sum)
  return {
    occupancy: percent(k.occupancy),
    roomsSold: sum.occupied,
    roomsAvailable: sum.available,
    roomRevenue: naira(toAmount(sum.roomRevenue)),
    averageRoomPrice: naira(k.adr),
    roomRevenuePerRoom: naira(k.revpar),
    totalRevenuePerRoom: naira(k.trevpar),
    totalRevenue: naira(k.revenue),
  }
}

type Sums = Awaited<ReturnType<typeof sums>>['now']

// Revenue by department and room revenue by channel, from the same closed days.
function breakdownOf(now: Sums) {
  return {
    totalRevenue: naira(toAmount(now.revenue)),
    departments: departmentsOf(now, null).map((d) => ({
      department: d.label,
      revenue: naira(d.amount),
      sharePercent: percent(d.share),
    })),
    channels: channelsOf(now, null).map((c) => ({
      channel: c.label,
      roomNights: c.nights,
      roomRevenue: naira(c.roomRevenue),
      sharePercent: percent(c.share),
    })),
  }
}

// Room figures with the revenue breakdown under `breakdown` (one tool since brick 1f, so help has a
// tool of its own), from one read of the closed days.
export async function roomFigures(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  const { now, before, lastYear } = await sums(ctx, scope, period)
  return {
    output: {
      hotels: scope.name,
      dates: period.label,
      from: period.from,
      to: period.to,
      hasFigures: now.days > 0,
      ...(now.days === 0
        ? {
            note: period.label.startsWith('today')
              ? "Today's figures come after tonight's night audit."
              : 'No closed days in these dates yet.',
          }
        : {}),
      ...(now.days > 0 ? kpiWords(now) : {}),
      lastYear: before ? { from: lastYear.from, to: lastYear.to, ...kpiWords(before) } : null,
      breakdown: now.days > 0 ? breakdownOf(now) : null,
    },
    links: [analyticsLink(scope, period)],
  }
}

export async function bookingsAhead(
  ctx: ToolContext,
  scope: Scope,
  nights: 7 | 30 | 90,
): Promise<ToolOutput> {
  const books = await analyticsOnTheBooks(ctx.db, ctx.access, { propertyId: scope.propertyId })
  const window = books.windows.find((w) => w.nights === nights)
  const first = books.nightly.slice(0, nights)
  const booked = window?.booked ?? first.reduce((n, d) => n + d.booked, 0)
  const available = window?.available ?? first.reduce((n, d) => n + d.available, 0)
  const occupancy =
    window?.occupancy ??
    (available ? dec(String(booked)).div(available).times(100).toFixed(1) : null)
  return {
    output: {
      hotels: scope.name,
      fromTonight: books.from,
      nights,
      hasHotels: books.hasHotels,
      roomNightsBooked: booked,
      roomNightsAvailable: available,
      occupancy: percent(occupancy),
      roomRevenue: window ? naira(window.roomRevenue) : null,
      averageRoomPrice: window ? naira(window.adr) : null,
      sameTimeLastYear: window?.lastYear
        ? {
            roomNightsBooked: window.lastYear.booked,
            occupancy: percent(window.lastYear.occupancy),
            roomRevenue: naira(window.lastYear.roomRevenue),
          }
        : null,
    },
    links: [
      {
        label: `Open Analytics, ${scope.propertyId ? scope.name : 'All hotels'}, on the books`,
        to: '/analytics',
        search: {},
        propertyId: scope.propertyId,
      },
    ],
  }
}
