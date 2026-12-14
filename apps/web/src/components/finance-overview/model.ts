// Words and links for the Finance overview (spec: docs/specs/stage-5-finance-home.md, "UI copy").
// Pure, so they're tested without a browser.
import { compactNaira, dec, type FinanceOverview, formatMoney, toAmount } from '@vento/shared'

type Period = FinanceOverview['period']

const monthName = (month: string, style: 'long' | 'short' = 'long') =>
  new Intl.DateTimeFormat('en-GB', { month: style, timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  )
const dayMonth = (date: string) =>
  `${Number(date.slice(8))} ${monthName(date.slice(0, 7), 'short')}`

// "December so far, to 13 Dec", or "November in full" before December's first night audit.
export function periodLine(period: Period): string {
  if (period.wholeMonth) return `${monthName(period.month)} in full`
  return `${monthName(period.month)} so far, to ${dayMonth(period.to)}`
}

// "Compared with 1–13 Nov", or "Compared with October".
export function comparedLine(period: Period): string {
  const { previous } = period
  if (period.wholeMonth) return `Compared with ${monthName(previous.month)}`
  return `Compared with ${Number(previous.from.slice(8))}–${dayMonth(previous.to)}`
}

// "₦12,480,350" on a tile: whole naira, rounded half-up once; a true minus for a loss.
export function wholeNaira(amount: string): string {
  const value = dec(amount).toDecimalPlaces(0)
  const text = formatMoney({ amount: toAmount(value.abs()), currency: 'NGN' }).replace(/\.00$/, '')
  return value.isNegative() ? `−${text}` : text
}

// The full amount, for the tile's accessible name: "₦12,480,350.25".
export const fullNaira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export type Change = { direction: 'up' | 'down' | 'same'; words: string }

// "₦1.2M more than this time last month", "₦300k less than October", "Same as this time last month".
export function changeLine(current: string, previous: string, period: Period): Change {
  const than = period.wholeMonth ? monthName(period.previous.month) : 'this time last month'
  const diff = dec(current).minus(previous)
  if (diff.isZero()) return { direction: 'same', words: `Same as ${than}` }
  const amount = compactNaira(toAmount(diff.abs()))
  return diff.isPositive()
    ? { direction: 'up', words: `${amount} more than ${than}` }
    : { direction: 'down', words: `${amount} less than ${than}` }
}

// How much of the money in went out, for the bar under the results: null with nothing in.
export function outShare(moneyIn: string, moneyOut: string): number | null {
  const income = dec(moneyIn)
  if (!income.greaterThan(0)) return null
  const out = dec(moneyOut)
  if (out.isNegative()) return 0
  return Number(out.div(income).times(100).toDecimalPlaces(0).toString())
}

// "₦450k overdue" under Owed to us.
export function owedLine(owed: NonNullable<FinanceOverview['owedToUs']>): string {
  if (dec(owed.total).isZero()) return 'Nobody owes us anything'
  if (dec(owed.overdue).isZero()) return 'Nothing overdue'
  return `${compactNaira(owed.overdue)} overdue`
}

// "₦120k due this week · ₦80k overdue" under We owe.
export function oweLine(owe: NonNullable<FinanceOverview['weOwe']>): string {
  if (dec(owe.total).isZero()) return "We don't owe any suppliers"
  const week = dec(owe.dueThisWeek).isZero()
    ? 'Nothing due this week'
    : `${compactNaira(owe.dueThisWeek)} due this week`
  const late = dec(owe.overdue).isZero()
    ? 'nothing overdue'
    : `${compactNaira(owe.overdue)} overdue`
  return `${week} · ${late}`
}

// Under Petty cash: where it's held.
export function pettyLine(petty: { floats: number }, allHotels: boolean): string {
  if (petty.floats === 0) return 'No petty cash set up yet'
  if (!allHotels) return 'In the float now'
  return petty.floats === 1 ? 'Held at 1 hotel' : `Held at ${petty.floats} hotels`
}

export type ReportLink = {
  report: 'profit_and_loss' | 'trial_balance'
  search: { hotel?: string; date: string; all?: 'true' }
}

// Money in, out and Profit open the P&L for the month: this hotel's, or with All hotels the one
// company's total when every one of its hotels is in view. Several companies: the viewer asks for a
// hotel. Links to one hotel's data carry ?hotel= (UX standard, section 8).
export function profitLink(data: FinanceOverview): ReportLink {
  const date = `${data.period.month}-01`
  if (data.propertyId)
    return { report: 'profit_and_loss', search: { hotel: data.propertyId, date } }
  const [company, ...others] = data.companies
  const hotel = company && data.hotels.find((h) => h.entityId === company.id)
  if (company?.wholeCompany && others.length === 0 && hotel) {
    return { report: 'profit_and_loss', search: { hotel: hotel.id, date, all: 'true' } }
  }
  return { report: 'profit_and_loss', search: { date } }
}

// Cash in the bank opens the trial balance of the first company shown with a balance.
export function bankLink(data: FinanceOverview): ReportLink | null {
  const company = data.cash?.bank?.companies.find((c) => c.balance !== null)
  const hotel =
    company &&
    (data.hotels.find((h) => h.id === data.propertyId) ??
      data.hotels.find((h) => h.entityId === company.entityId))
  if (!hotel) return null
  return { report: 'trial_balance', search: { hotel: hotel.id, date: `${data.period.month}-01` } }
}

// The line under Cash in the bank: whose accounts, or why there's nothing to show.
export function bankLine(bank: NonNullable<NonNullable<FinanceOverview['cash']>['bank']>): string {
  const shown = bank.companies.filter((c) => c.balance !== null)
  if (shown.length === 0) return 'Not available for your hotels'
  const hidden = bank.companies.length - shown.length
  const names =
    shown.length === 1
      ? `${shown[0]?.name}'s bank accounts`
      : `${shown.length} companies' bank accounts`
  return hidden > 0 ? `${names} · ${hidden} not available for your hotels` : names
}
