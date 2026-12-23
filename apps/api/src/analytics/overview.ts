// analytics.overview (spec: docs/specs/stage-6-analytics.md): occupancy, ADR, RevPAR, TRevPAR and
// revenue for one hotel or All hotels over a period, against the previous period or last year, with
// the trend, departments, channels and (All hotels) one row per hotel. Read only: every figure is
// summed from closed days (sumDays) and divided once (kpisOf), so a hotel's figures equal its
// Manager's flash and Revenue report for the same dates, and All hotels equals the sum of hotels.
// Days before go-live come from past figures (brick 1b) and count like closes, without channels.
import {
  type AnalyticsChannel,
  type AnalyticsDepartment,
  type AnalyticsFigure,
  type AnalyticsKpis,
  type AnalyticsOverview,
  type AnalyticsOverviewInput,
  type AnalyticsTrendPoint,
  addDays,
  analyticsOverviewInputSchema,
  calendarDateIn,
  comparisonRange,
  type DateRange,
  type DayCloseFigures,
  DEPARTMENT_LABELS,
  DEPARTMENTS,
  type Department,
  datesIn,
  datesLabel,
  dec,
  longDay,
  periodRange,
  toAmount,
  weekStartOf,
} from '@vento/shared'
import { and, eq, inArray, max, sql } from 'drizzle-orm'
import { pastFigures } from '../db/schema/analytics.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { Reader } from '../folios/context.ts'
import type { Access } from '../tenancy/access.ts'
import { channelLabel, type Day, dayOfClose, dayOfPast, kpisOf, type Sum, sumDays } from './days.ts'
import { hotelsInView, notLiveNote, requireAnalytics } from './view.ts'

const TOP_CHANNELS = 8

// Closed days of some hotels between two dates, and their past figures from the old system
// (brick 1b; only ever before go-live, so a date has one or the other).
export async function daysIn(
  db: Reader,
  organizationId: string,
  hotelIds: readonly string[],
  range: DateRange,
): Promise<Day[]> {
  if (hotelIds.length === 0) return []
  const between = (column: typeof dayCloses.businessDate | typeof pastFigures.businessDate) =>
    sql`${column} between ${range.from}::date and ${range.to}::date`
  const [closes, past] = await Promise.all([
    db
      .select({
        propertyId: dayCloses.propertyId,
        date: dayCloses.businessDate,
        figures: dayCloses.figures,
      })
      .from(dayCloses)
      .where(
        and(
          eq(dayCloses.organizationId, organizationId),
          inArray(dayCloses.propertyId, [...hotelIds]),
          between(dayCloses.businessDate),
        ),
      ),
    db
      .select({
        propertyId: pastFigures.propertyId,
        date: pastFigures.businessDate,
        roomsAvailable: pastFigures.roomsAvailable,
        roomsOccupied: pastFigures.roomsOccupied,
        roomRevenue: pastFigures.roomRevenue,
        foodDrinkRevenue: pastFigures.foodDrinkRevenue,
        otherRevenue: pastFigures.otherRevenue,
      })
      .from(pastFigures)
      .where(
        and(
          eq(pastFigures.organizationId, organizationId),
          inArray(pastFigures.propertyId, [...hotelIds]),
          between(pastFigures.businessDate),
        ),
      ),
  ])
  return [
    ...past.map(dayOfPast),
    ...closes.map((r) => dayOfClose(r.propertyId, r.date, r.figures as DayCloseFigures)),
  ]
}

async function lastClosesOf(db: Reader, organizationId: string, hotelIds: readonly string[]) {
  if (hotelIds.length === 0) return new Map<string, string>()
  const rows = await db
    .select({ propertyId: dayCloses.propertyId, last: max(dayCloses.businessDate) })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, organizationId),
        inArray(dayCloses.propertyId, [...hotelIds]),
      ),
    )
    .groupBy(dayCloses.propertyId)
  return new Map(rows.flatMap((r) => (r.last ? [[r.propertyId, r.last] as const] : [])))
}

const figure = (value: string | null, compared: string | null | undefined): AnalyticsFigure => ({
  value,
  compared: compared ?? null,
})

function kpisAgainst(now: Sum, before: Sum | null): AnalyticsKpis {
  const a = kpisOf(now)
  const b = before && before.days > 0 ? kpisOf(before) : null
  return {
    occupancy: figure(a.occupancy, b?.occupancy),
    adr: figure(a.adr, b?.adr),
    revpar: figure(a.revpar, b?.revpar),
    trevpar: figure(a.trevpar, b?.trevpar),
    revenue: figure(a.revenue, b?.revenue),
  }
}

const shareOf = (part: ReturnType<typeof dec>, whole: ReturnType<typeof dec>) =>
  whole.isZero() ? null : part.div(whole).times(100).toFixed(1)

// Past figures keep food and drink as one figure and laundry within other: with any past day in the
// period or its comparison, every day is shown that way, so each line compares like for like.
const FOLDED: Record<string, string> = { beverage: 'food', laundry: 'other_operated' }
const FOLDED_LABELS: Record<string, string> = { food: 'Food and drink' }

function folded(sum: Sum): Map<string, ReturnType<typeof dec>> {
  const out = new Map<string, ReturnType<typeof dec>>()
  for (const [key, value] of sum.departments) {
    const into = FOLDED[key] ?? key
    out.set(into, (out.get(into) ?? dec('0')).plus(value))
  }
  return out
}

export function departmentsOf(now: Sum, before: Sum | null): AnalyticsDepartment[] {
  const fold = now.pastDays > 0 || (before?.pastDays ?? 0) > 0
  const mine = fold ? folded(now) : now.departments
  const theirs = before ? (fold ? folded(before) : before.departments) : null
  const compared = (value: ReturnType<typeof dec> | undefined) =>
    before && before.days > 0 ? toAmount(value ?? dec('0')) : null
  const list: AnalyticsDepartment[] = DEPARTMENTS.filter(
    (key) =>
      key === 'rooms' ||
      !(mine.get(key) ?? dec('0')).isZero() ||
      !(theirs?.get(key) ?? dec('0')).isZero(),
  ).map((key) => {
    const amount = mine.get(key) ?? dec('0')
    return {
      key,
      label: (fold ? FOLDED_LABELS[key] : undefined) ?? DEPARTMENT_LABELS[key as Department],
      amount: toAmount(amount),
      share: shareOf(amount, now.revenue),
      compared: compared(theirs?.get(key)),
    }
  })
  if (!now.corrections.isZero() || !(before?.corrections ?? dec('0')).isZero()) {
    list.push({
      key: 'corrections',
      label: 'Corrections',
      amount: toAmount(now.corrections),
      share: shareOf(now.corrections, now.revenue),
      compared: compared(before?.corrections),
    })
  }
  return list
}

export function channelsOf(now: Sum, before: Sum | null): AnalyticsChannel[] {
  const sorted = [...now.channels.entries()].sort((a, b) =>
    b[1].roomRevenue.comparedTo(a[1].roomRevenue),
  )
  const top = sorted.slice(0, TOP_CHANNELS)
  const rest = sorted.slice(TOP_CHANNELS)
  // Past days have no channels: shares are of the closes' room revenue, and a comparison made of
  // past days only has nothing to compare a channel with.
  const has = before !== null && before.days > before.pastDays
  const whole = sorted.reduce((sum, [, c]) => sum.plus(c.roomRevenue), dec('0'))
  const row = (
    key: string,
    label: string,
    nights: number,
    revenue: ReturnType<typeof dec>,
    compared: ReturnType<typeof dec> | null,
  ): AnalyticsChannel => ({
    key,
    label,
    nights,
    roomRevenue: toAmount(revenue),
    adr: nights ? toAmount(revenue.div(nights)) : null,
    share: shareOf(revenue, whole),
    compared: has ? toAmount(compared ?? dec('0')) : null,
  })
  const list = top.map(([key, c]) =>
    row(
      key,
      channelLabel(key),
      c.nights,
      c.roomRevenue,
      before?.channels.get(key)?.roomRevenue ?? null,
    ),
  )
  if (rest.length > 0) {
    const keys = new Set(rest.map(([key]) => key))
    const earlier = [...(before?.channels.entries() ?? [])]
      .filter(([key]) => keys.has(key))
      .reduce((sum, [, c]) => sum.plus(c.roomRevenue), dec('0'))
    list.push(
      row(
        'other',
        'Other channels',
        rest.reduce((n, [, c]) => n + c.nights, 0),
        rest.reduce((sum, [, c]) => sum.plus(c.roomRevenue), dec('0')),
        earlier,
      ),
    )
  }
  return list
}

// Buckets of dates: each business date, or (Year to date) each week from its Monday.
function bucketsOf(range: DateRange, weekly: boolean): { key: string; dates: string[] }[] {
  const out: { key: string; dates: string[] }[] = []
  for (const date of datesIn(range)) {
    const key = weekly ? weekStartOf(date) : date
    const last = out.at(-1)
    if (last && last.key === key) last.dates.push(date)
    else out.push({ key, dates: [date] })
  }
  return out
}

function pointOf(days: readonly Day[]) {
  if (days.length === 0) return { occupancy: null, revpar: null }
  const k = kpisOf(sumDays(days))
  return { occupancy: k.occupancy, revpar: k.revpar }
}

function trendOf(
  days: readonly Day[],
  range: DateRange,
  compared: readonly Day[],
  comparison: DateRange | null,
  weekly: boolean,
): AnalyticsTrendPoint[] {
  const byDate = (list: readonly Day[]) => {
    const map = new Map<string, Day[]>()
    for (const d of list) map.set(d.date, [...(map.get(d.date) ?? []), d])
    return map
  }
  const now = byDate(days)
  const before = byDate(compared)
  const theirs = comparison ? bucketsOf(comparison, weekly) : []
  return bucketsOf(range, weekly).map((bucket, i) => {
    const current = pointOf(bucket.dates.flatMap((d) => now.get(d) ?? []))
    const other = theirs[i]
    const earlier = other ? pointOf(other.dates.flatMap((d) => before.get(d) ?? [])) : null
    return {
      date: bucket.key,
      occupancy: current.occupancy,
      revpar: current.revpar,
      comparedDate: other?.key ?? null,
      comparedOccupancy: earlier?.occupancy ?? null,
      comparedRevpar: earlier?.revpar ?? null,
    }
  })
}

// "Channels from go-live, 1 Oct 2026." when past figures are in the period or its comparison.
async function channelsNoteOf(
  db: Reader,
  organizationId: string,
  propertyId: string | null,
  now: Sum,
  before: Sum | null,
): Promise<string | null> {
  if (now.pastDays === 0 && (before?.pastDays ?? 0) === 0) return null
  if (!propertyId) return "Channels from each hotel's go-live."
  const [hotel] = await db
    .select({ liveSince: properties.liveSince })
    .from(properties)
    .where(and(eq(properties.organizationId, organizationId), eq(properties.id, propertyId)))
  return hotel?.liveSince
    ? `Channels from go-live, ${longDay(hotel.liveSince)}.`
    : 'Channels from go-live.'
}

const groupBy = (days: readonly Day[]) => {
  const map = new Map<string, Day[]>()
  for (const d of days) map.set(d.propertyId, [...(map.get(d.propertyId) ?? []), d])
  return map
}

export async function analyticsOverview(
  db: Reader,
  access: Access,
  raw: AnalyticsOverviewInput,
): Promise<AnalyticsOverview> {
  requireAnalytics(access)
  const input = analyticsOverviewInputSchema.parse(raw)
  const compare = input.period === 'year_to_date' ? 'last_year' : input.compare
  const { live, notLive } = await hotelsInView(db, access, input.propertyId)
  const lastCloses = await lastClosesOf(
    db,
    access.organizationId,
    live.map((h) => h.id),
  )
  const closed = live.filter((h) => lastCloses.has(h.id))
  const notes = input.propertyId ? [] : notLive.map(notLiveNote)
  const latest = (list: readonly string[]) => [...list].sort().at(-1)
  const B =
    latest(closed.map((h) => h.businessDate)) ??
    latest([...live, ...notLive].map((h) => h.businessDate)) ??
    // No hotel in view: the empty state still needs dates.
    calendarDateIn('Africa/Lagos')
  const L = latest([...lastCloses.values()]) ?? addDays(B, -1)
  const range = periodRange(input.period, B, L)
  const comparison = comparisonRange(input.period, range, compare)
  const ids = closed.map((h) => h.id)
  const [days, earlier] = await Promise.all([
    daysIn(db, access.organizationId, ids, range),
    comparison ? daysIn(db, access.organizationId, ids, comparison) : Promise.resolve([]),
  ])
  const now = sumDays(days)
  const before = comparison ? sumDays(earlier) : null
  if (comparison && earlier.length === 0 && days.length > 0) {
    notes.push(`No figures for ${datesLabel(comparison, compare === 'last_year')}`)
  }
  const hotelsBehind = input.propertyId
    ? []
    : closed
        .filter((h) => (lastCloses.get(h.id) ?? '') < range.to)
        .map((h) => ({ id: h.id, name: h.name, to: lastCloses.get(h.id) ?? range.to }))
  const mine = groupBy(days)
  const theirs = groupBy(earlier)
  const hotels = input.propertyId
    ? null
    : closed
        .map((h) => {
          const sum = sumDays(mine.get(h.id) ?? [])
          const prior = before ? sumDays(theirs.get(h.id) ?? []) : null
          const last = lastCloses.get(h.id) ?? range.to
          return {
            id: h.id,
            name: h.name,
            to: last < range.to ? last : range.to,
            total: sum.revenue,
            ...kpisAgainst(sum, prior),
          }
        })
        .sort((a, b) => b.total.comparedTo(a.total) || a.name.localeCompare(b.name))
        .map(({ total: _, ...row }) => row)
  return {
    propertyId: input.propertyId,
    hasFigures: closed.length > 0,
    period: {
      key: input.period,
      from: range.from,
      to: range.to,
      label: range.label,
      hotelsBehind,
    },
    compare,
    comparison: comparison
      ? {
          from: comparison.from,
          to: comparison.to,
          label: comparison.label,
          short: comparison.short,
          hasFigures: earlier.length > 0,
        }
      : null,
    kpis: kpisAgainst(now, before),
    rooms: {
      occupied: now.occupied,
      available: now.available,
      roomRevenue: toAmount(now.roomRevenue),
    },
    trend: {
      unit: input.period === 'year_to_date' ? 'week' : 'day',
      points: trendOf(days, range, earlier, comparison, input.period === 'year_to_date'),
    },
    departments: departmentsOf(now, before),
    channels: channelsOf(now, before),
    channelsNote: await channelsNoteOf(db, access.organizationId, input.propertyId, now, before),
    hotels,
    notes,
  }
}
