// What a tool covers: which hotels (always among the ones the person can see, never from the
// model's say-so) and which business dates. A hotel named by the model is looked up in that list
// only, so a hotel outside it reads "You don't have access to that hotel." and its existence is never
// confirmed. Dates are business dates: "yesterday" is the night before tonight's audit.
import {
  ANALYTICS_PERIODS,
  type AnalyticsPeriod,
  addDays,
  type DateRange,
  datesLabel,
  longDay,
  nightsBetween,
  periodRange,
  weekStartOf,
} from '@vento/shared'
import type { Hotel } from '../finance/context.ts'

export const ASK_PERIODS = [
  'today',
  'yesterday',
  'this_week',
  'this_month',
  'last_month',
  'last_30_days',
  'year_to_date',
  'dates',
] as const
export type AskPeriod = (typeof ASK_PERIODS)[number]

// The longest range a tool reads in one go.
export const MAX_DAYS = 366

export type Scope = {
  hotels: Hotel[]
  // For links: the one hotel shown, or null for All hotels.
  propertyId: string | null
  name: string
}

export class ScopeProblem extends Error {}

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

export function scopeOf(
  visible: readonly Hotel[],
  inView: Hotel | null,
  named: string | null,
): Scope {
  const all = (): Scope => ({ hotels: [...visible], propertyId: null, name: 'all your hotels' })
  const one = (hotel: Hotel): Scope => ({ hotels: [hotel], propertyId: hotel.id, name: hotel.name })
  if (named === null || named.trim() === '') return inView ? one(inView) : all()
  const wanted = plain(named)
  if (/^(all|all hotels|the group|group|every hotel)$/.test(wanted)) return all()
  const found =
    visible.find((h) => h.id === named.trim()) ??
    visible.find((h) => plain(h.name) === wanted) ??
    visible.find((h) => plain(h.name).includes(wanted) || wanted.includes(plain(h.name)))
  if (!found) throw new ScopeProblem("You don't have access to that hotel.")
  return one(found)
}

export type Period = DateRange & { label: string; analytics: AnalyticsPeriod | null }

// Tonight's business date of the hotels in scope (the latest among them); the night before it is
// the last one night audit has closed.
export function periodOf(
  hotels: readonly Hotel[],
  period: AskPeriod,
  dates: { from: string | null; to: string | null },
  fallbackToday: string,
): Period {
  const B =
    hotels
      .map((h) => h.businessDate)
      .sort()
      .at(-1) ?? fallbackToday
  const L = addDays(B, -1)
  if (period === 'today') return { from: B, to: B, label: `today, ${longDay(B)}`, analytics: null }
  if (period === 'yesterday') {
    return { from: L, to: L, label: `yesterday, ${longDay(L)}`, analytics: null }
  }
  if (period === 'this_week') {
    const range = { from: weekStartOf(L), to: L }
    return { ...range, label: `this week, ${datesLabel(range)}`, analytics: null }
  }
  if (period === 'dates') {
    const { from, to } = dates
    if (!from || !to || from > to) throw new ScopeProblem('Give a start date on or before the end.')
    if (nightsBetween(from, to) >= MAX_DAYS) throw new ScopeProblem('Ask for a year or less.')
    return { from, to, label: datesLabel({ from, to }, true), analytics: null }
  }
  const named = ANALYTICS_PERIODS.find((p) => p === period) ?? 'this_month'
  const range = periodRange(named, B, L)
  return { from: range.from, to: range.to, label: range.label, analytics: named }
}
