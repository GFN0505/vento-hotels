// Ask Vento's Analytics tools: room figures, revenue by department and channel, and bookings ahead.
// Each sums the same closed days with the same maths as the Analytics page (daysIn, sumDays, kpisOf,
// departmentsOf, channelsOf, analyticsOnTheBooks), so an answer matches the screen. Money goes to
// the model already written as ₦ with two decimals: the model never adds anything up.
import { dec, formatMoney, lastYearRange, toAmount } from '@vento/shared'
import { kpisOf, sumDays } from '../analytics/days.ts'
import { type BooksWindowNights, onTheBooksFor } from '../analytics/on-the-books.ts'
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

type BooksWindow = Awaited<ReturnType<typeof onTheBooksFor>>['windows'][number]

// This year against the same nights a year earlier as the books stood then (pace): occupancy in
// percentage points and room revenue in percent, worked out here so the model never subtracts
// (exported for its test).
export function paceOf(w: Pick<BooksWindow, 'occupancy' | 'roomRevenue' | 'lastYear'>) {
  const ly = w.lastYear
  if (!ly) return null
  const points =
    w.occupancy !== null && ly.occupancy !== null
      ? dec(w.occupancy).minus(ly.occupancy).toFixed(1)
      : null
  const revenueChange = dec(ly.roomRevenue).isZero()
    ? null
    : dec(w.roomRevenue).minus(ly.roomRevenue).div(ly.roomRevenue).times(100).toFixed(1)
  return {
    roomNightsBooked: ly.booked,
    occupancy: percent(ly.occupancy),
    roomRevenue: naira(ly.roomRevenue),
    // Occupancy this year less last year's, in percentage points (never a percent of it).
    occupancyAhead:
      points === null ? null : `${points.startsWith('-') ? '' : '+'}${points} percentage points`,
    roomRevenueChangePercent: revenueChange === null ? null : `${revenueChange}%`,
  }
}

const windowWords = (w: BooksWindow) => ({
  nights: w.nights,
  roomNightsBooked: w.booked,
  roomNightsAvailable: w.available,
  occupancy: percent(w.occupancy),
  roomRevenue: naira(w.roomRevenue),
  averageRoomPrice: naira(w.adr),
  sameTimeLastYear: paceOf(w),
})

// Brick 1g: the asked window, and the forward look (30, 60 and 90 nights against the same point
// last year) on every call, from the Analytics page's own books.
export async function bookingsAhead(
  ctx: ToolContext,
  scope: Scope,
  nights: BooksWindowNights,
): Promise<ToolOutput> {
  const books = await onTheBooksFor(
    ctx.db,
    ctx.access,
    { propertyId: scope.propertyId },
    [...new Set<BooksWindowNights>([nights, 30, 60, 90])].sort((a, b) => a - b),
  )
  const asked = books.windows.find((w) => w.nights === nights)
  const kept = books.windows.some((w) => w.lastYear)
  return {
    output: {
      hotels: scope.name,
      fromTonight: books.from,
      hasHotels: books.hasHotels,
      ...(asked ? windowWords(asked) : { nights }),
      forwardLook: books.windows.filter((w) => w.nights !== 7).map(windowWords),
      lastYearNote: kept
        ? 'Last year is kept for the next 30 and 90 nights only, so 60 nights has none.'
        : books.keptFrom
          ? `Vento kept the books from ${books.keptFrom}: the same time last year shows a year after that.`
          : 'No books from a year ago yet: the same time last year shows once a year of night audits has kept them.',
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
