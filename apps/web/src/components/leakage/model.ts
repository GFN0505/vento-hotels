// The leakage view's words, kept pure so they're unit-tested: the header line, an exception's
// meta line and amount, and the message for a date with no report.
import { type ExceptionItem, formatMoney, formatRateDate, type OwnerReport } from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
export const longDate = (date: string) => formatRateDate(date, true)
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export const clock = (at: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(at))

// "Owner's daily report · 25 Nov 2026 · closed 01:01 by Ibrahim Musa"
export function subtitleOf(report: OwnerReport): string {
  if (!report.date) return "Owner's daily report"
  const closed = report.close
    ? ` · closed ${clock(report.close.closedAt, report.hotel.timeZone)} by ${report.close.closedByName}`
    : ''
  return `Owner's daily report · ${longDate(report.date)}${closed}`
}

// "Tunde Bello · Reason: posted to wrong room · approved by Kunle Ade"
export function metaOf(item: ExceptionItem): string {
  return [
    item.by,
    item.reason ? `Reason: ${item.reason}` : null,
    item.approvedBy ? `approved by ${item.approvedBy}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

// "₦8,000.00", "₦1,000.00 short", "₦500.00 over" (ux-writing: variances are neutral)
export function amountOf(item: ExceptionItem): string | null {
  if (!item.amount) return null
  const money = formatMoney({ amount: item.amount, currency: item.currency })
  if (item.sign === 'short') return `${money} short`
  if (item.sign === 'over') return `${money} over`
  return money
}

// What a date without a report says (spec: "Empty, error and edge cases").
export function noReportOf(report: OwnerReport): string {
  const name = report.hotel.name
  if (report.state === 'never') {
    return `No day close at ${name} yet. The report comes after its first night audit.`
  }
  const date = report.date ? longDate(report.date) : ''
  if (report.state === 'open') return `${date} is still open. Its report comes after night audit.`
  return `No day close for ${date} at ${name}.`
}
