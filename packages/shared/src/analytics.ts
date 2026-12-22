// Analytics (spec: docs/specs/stage-6-analytics.md): the period picker's dates and words. Pure date
// maths on calendar dates ("YYYY-MM-DD"), shared so the API and its tests agree on every range.
// Periods run to the last closed business date (night audit's day closes), never the wall clock.
import { z } from 'zod'
import { addDays } from './dates.ts'
import { addMonths, monthLastDay } from './ledger.ts'

export const ANALYTICS_PERIODS = [
  'this_month',
  'last_month',
  'last_30_days',
  'year_to_date',
] as const
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number]
export const analyticsPeriodSchema = z.enum(ANALYTICS_PERIODS)

export const ANALYTICS_COMPARES = ['previous_period', 'last_year'] as const
export type AnalyticsCompare = (typeof ANALYTICS_COMPARES)[number]
export const analyticsCompareSchema = z.enum(ANALYTICS_COMPARES)

export const ANALYTICS_PERIOD_LABELS: Record<AnalyticsPeriod, string> = {
  this_month: 'This month',
  last_month: 'Last month',
  last_30_days: 'Last 30 days',
  year_to_date: 'Year to date',
}

export const ANALYTICS_COMPARE_LABELS: Record<AnalyticsCompare, string> = {
  previous_period: 'Previous period',
  last_year: 'Last year',
}

// Year to date has no previous period: it compares with last year only.
export function comparesFor(period: AnalyticsPeriod): readonly AnalyticsCompare[] {
  return period === 'year_to_date' ? ['last_year'] : ANALYTICS_COMPARES
}

export type DateRange = { from: string; to: string }

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const
const LONG_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const

const dayOf = (date: string) => Number(date.slice(8, 10))
const monthIndex = (date: string) => Number(date.slice(5, 7)) - 1
const yearOf = (date: string) => date.slice(0, 4)
const monthKey = (date: string) => date.slice(0, 7)
const firstOf = (month: string) => `${month}-01`
const shortMonth = (date: string) => SHORT_MONTHS[monthIndex(date)] ?? ''
const longMonth = (date: string) => LONG_MONTHS[monthIndex(date)] ?? ''

// "21 Dec"
export const shortDay = (date: string) => `${dayOf(date)} ${shortMonth(date)}`
// "12 Dec 2026"
export const longDay = (date: string) => `${shortDay(date)} ${yearOf(date)}`

// "1–21 Nov", "28 Nov–21 Dec", "21 Dec 2025–19 Jan 2026"; one day: "21 Nov".
export function datesLabel({ from, to }: DateRange, withYear = false): string {
  const year = withYear ? ` ${yearOf(to)}` : ''
  if (from === to) return `${shortDay(from)}${year}`
  if (yearOf(from) !== yearOf(to)) return `${longDay(from)}–${longDay(to)}`
  if (monthKey(from) === monthKey(to)) return `${dayOf(from)}–${shortDay(to)}${year}`
  return `${shortDay(from)}–${shortDay(to)}${year}`
}

const isMonthEnd = (date: string) => date === monthLastDay(monthKey(date))

export type PeriodRange = DateRange & {
  // This month before the month's first close: last month in full instead.
  startsAfterTonight: boolean
  // "December so far, to 21 Dec"
  label: string
}

// The period's dates, from the business date B and the last closed date L (All hotels: the latest of
// each among the hotels).
export function periodRange(period: AnalyticsPeriod, B: string, L: string): PeriodRange {
  const month = monthKey(B)
  if (period === 'this_month') {
    if (L >= firstOf(month)) {
      const label = isMonthEnd(L) ? longMonth(L) : `${longMonth(L)} so far, to ${shortDay(L)}`
      return { from: firstOf(month), to: L, startsAfterTonight: false, label }
    }
    const before = addMonths(month, -1)
    const last = monthLastDay(before)
    const to = L >= firstOf(before) && L < last ? L : last
    return {
      from: firstOf(before),
      to,
      startsAfterTonight: true,
      label: `${longMonth(last)} (this month starts after tonight's audit)`,
    }
  }
  if (period === 'last_month') {
    const before = addMonths(month, -1)
    return {
      from: firstOf(before),
      to: monthLastDay(before),
      startsAfterTonight: false,
      label: `${longMonth(firstOf(before))} ${yearOf(firstOf(before))}`,
    }
  }
  if (period === 'last_30_days') {
    return {
      from: addDays(L, -29),
      to: L,
      startsAfterTonight: false,
      label: `Last 30 days, to ${shortDay(L)}`,
    }
  }
  return {
    from: `${yearOf(L)}-01-01`,
    to: L,
    startsAfterTonight: false,
    label: `${yearOf(L)} so far, to ${shortDay(L)}`,
  }
}

// The same calendar date a year earlier; 29 Feb has none (it drops out, spec ⚑ 5).
export function lastYearOf(date: string): string | null {
  if (date.slice(5) === '02-29') return null
  return `${String(Number(yearOf(date)) - 1).padStart(4, '0')}${date.slice(4)}`
}

// A range a year earlier: a start on 29 Feb moves to 1 Mar, an end on 29 Feb to 28 Feb.
export function lastYearRange({ from, to }: DateRange): DateRange {
  return {
    from: lastYearOf(from) ?? lastYearOf(addDays(from, 1)) ?? from,
    to: lastYearOf(to) ?? lastYearOf(addDays(to, -1)) ?? to,
  }
}

export type ComparisonRange = DateRange & {
  // "1–21 Nov"
  label: string
  // What a change is "on": "Nov", "Dec 2025", "the 30 days before", "2025".
  short: string
}

export function comparisonRange(
  period: AnalyticsPeriod,
  range: DateRange,
  compare: AnalyticsCompare,
): ComparisonRange | null {
  if (compare === 'last_year') {
    const ly = lastYearRange(range)
    const short =
      period === 'year_to_date'
        ? yearOf(ly.from)
        : period === 'last_30_days'
          ? 'last year'
          : `${shortMonth(ly.to)} ${yearOf(ly.to)}`
    return { ...ly, label: datesLabel(ly, true), short }
  }
  if (period === 'year_to_date') return null
  if (period === 'last_30_days') {
    const before = { from: addDays(range.from, -30), to: addDays(range.from, -1) }
    return { ...before, label: datesLabel(before), short: 'the 30 days before' }
  }
  const before = addMonths(monthKey(range.from), -1)
  const last = monthLastDay(before)
  // A whole month against the whole month before; part of one against the same days, clamped to
  // the month before's length (1–31 Mar against 1–28 Feb).
  const whole = range.from === firstOf(monthKey(range.from)) && isMonthEnd(range.to)
  const sameDay = `${before}-${range.to.slice(8, 10)}`
  const to = whole || sameDay > last ? last : sameDay
  const prev = { from: firstOf(before), to }
  return { ...prev, label: datesLabel(prev), short: shortMonth(last) }
}

// Every calendar date of a range, oldest first.
export function datesIn({ from, to }: DateRange): string[] {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

export const isWeekend = (date: string) => {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return weekday === 0 || weekday === 6
}
