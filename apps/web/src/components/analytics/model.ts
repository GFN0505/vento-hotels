// Words and figures for Analytics (spec: docs/specs/stage-6-analytics.md, "UI copy"). Pure, so
// they're tested without a browser. Every amount arrives as a decimal string and is formatted with
// the shared decimal helpers; nothing here is calculated in floats except chart positions.
import {
  type AnalyticsCompare,
  type AnalyticsOverview,
  type AnalyticsPeriod,
  comparesFor,
  dec,
  longDay,
  shortDay,
} from '@vento/shared'
import { fullNaira, wholeNaira } from '../finance-overview/model'

export { fullNaira, wholeNaira }

const grouped = new Intl.NumberFormat('en-GB')

// "₦48.2m", "₦1,463.4m", "₦92k", "₦640": the compact form of the designs (ExecHome), for revenue
// and for the naira part of a change. Rounded half-up once.
export function compactNaira(amount: string): string {
  const value = dec(amount)
  const sign = value.isNegative() ? '−' : ''
  const abs = value.abs()
  if (abs.gte(1_000_000)) {
    const [whole = '0', tenth = '0'] = abs.div(1_000_000).toFixed(1).split('.')
    const millions =
      tenth === '0' ? grouped.format(Number(whole)) : `${grouped.format(Number(whole))}.${tenth}`
    return `${sign}₦${millions}m`
  }
  if (abs.gte(1_000)) return `${sign}₦${abs.div(1_000).toFixed(0)}k`
  return `${sign}₦${abs.toFixed(0)}`
}

// "78.4%"; null (nothing to divide by) is a dash, never a zero.
export const percent = (value: string | null) => (value === null ? '—' : `${value}%`)

// "62%" for on the books, where a tenth of a point is noise.
export const wholePercent = (value: string | null) =>
  value === null ? '—' : `${dec(value).toDecimalPlaces(0).toString()}%`

export const count = (n: number) => grouped.format(n)

// A line's share of the total, one decimal, with a true minus for Corrections that reduce it.
export const share = (value: string) => `${dec(value).toFixed(1).replace('-', '−')}%`

export type Kind = 'points' | 'money'

export type Change = {
  direction: 'up' | 'down' | 'same' | 'none'
  // The tile's sentence: "4.2 pts up on Nov", "12% up · ₦1.2m more on Nov", "No figures for 1–21 Nov".
  words: string
  // The row's short form: "+4.2 pts", "+12%", "−3%", "Same", "".
  short: string
}

type Comparison = AnalyticsOverview['comparison']

const NONE: Change = { direction: 'none', words: '', short: '' }

// A figure against the same figure over the comparison dates.
export function change(
  value: string | null,
  compared: string | null,
  kind: Kind,
  comparison: Comparison,
): Change {
  if (!comparison || value === null) return NONE
  if (compared === null) {
    return { direction: 'none', words: `No figures for ${comparison.label}`, short: '' }
  }
  const on = comparison.short
  const diff = dec(value).minus(compared)
  if (diff.isZero()) return { direction: 'same', words: `Same as ${on}`, short: 'Same' }
  const direction = diff.isPositive() ? 'up' : 'down'
  const sign = direction === 'up' ? '+' : '−'
  if (kind === 'points') {
    const pts = diff.abs().toFixed(1)
    return { direction, words: `${pts} pts ${direction} on ${on}`, short: `${sign}${pts} pts` }
  }
  const naira = compactNaira(diff.abs().toFixed(2))
  const more = direction === 'up' ? 'more' : 'less'
  const base = dec(compared)
  if (base.isZero()) return { direction, words: `${naira} ${more} on ${on}`, short: 'New' }
  const pct = diff.abs().div(base.abs()).times(100).toDecimalPlaces(0)
  const pctWords = pct.isZero() ? 'Under 1%' : `${pct.toString()}%`
  return {
    direction,
    words: `${pctWords} ${direction} · ${naira} ${more} on ${on}`,
    short: pct.isZero() ? `${sign}<1%` : `${sign}${pct.toString()}%`,
  }
}

// "All hotels · December so far, to 21 Dec · vs 1–21 Nov"
export function headerLine(where: string, data: AnalyticsOverview): string {
  const vs = data.comparison ? ` · vs ${data.comparison.label}` : ''
  return `${where} · ${data.period.label}${vs}`
}

// "Kora Abuja to 19 Dec", then the server's notes ("Kora Lekki isn't live yet.").
export function noteLines(data: AnalyticsOverview): string[] {
  const behind = data.period.hotelsBehind.map((h) => `${h.name} to ${shortDay(h.to)}`)
  return [...behind, ...data.notes]
}

// The compare actually used: Year to date has no previous period, so it reads against last year.
export function effectiveCompare(period: AnalyticsPeriod, compare: AnalyticsCompare) {
  const allowed = comparesFor(period)
  return allowed.includes(compare) ? compare : (allowed[0] ?? 'last_year')
}

// "Kept from 12 Dec 2026. Same time last year shows from 12 Dec 2027."
export function keptLine(keptFrom: string | null): string {
  if (!keptFrom) return 'Same time last year shows a year after the first night audit.'
  const year = Number(keptFrom.slice(0, 4)) + 1
  // 29 Feb has no date a year on: the day after.
  const rest = keptFrom.slice(4) === '-02-29' ? '-03-01' : keptFrom.slice(4)
  return `Kept from ${longDay(keptFrom)}. Same time last year shows from ${longDay(`${year}${rest}`)}.`
}

// "07:42", the time the figures on screen were loaded, for the offline line.
export const loadedAt = (at: number) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    new Date(at),
  )

// A trend point's date: "21 Dec", or for weekly points "Week of 1 Dec".
export const pointDate = (date: string, unit: 'day' | 'week') =>
  unit === 'week' ? `Week of ${shortDay(date)}` : shortDay(date)

// A round top for the RevPAR axis: 1, 2, 2.5 or 5 times a power of ten at or above the highest value.
export function niceMax(max: number): number {
  if (!(max > 0)) return 1
  const power = 10 ** Math.floor(Math.log10(max))
  const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= max) ?? 10
  return step * power
}
