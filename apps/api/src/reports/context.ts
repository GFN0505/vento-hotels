// What every report does first (spec: docs/specs/stage-1-reports.md): the feature switch, the
// report's readers (REPORTS in @vento/shared), the hotel (in the caller's organization and hotels;
// archived hotels stay readable), and its dates checked against how the report is dated. Then the
// helpers that build the one generic view every report returns.
import { ORPCError } from '@orpc/server'
import {
  addDays,
  DEFAULT_REPORT_DAYS,
  formatRateDate,
  MAX_REPORT_DAYS,
  MAX_REPORT_ROWS,
  monthFirstDay,
  monthLastDay,
  nightsBetween,
  REPORTS,
  type ReportColumn,
  type ReportInput,
  type ReportKey,
  type ReportRow,
  type ReportTable,
  type ReportView,
  reportFeature,
} from '@vento/shared'
import { and, desc, eq, lte } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { type BookingHotel, readBookingHotel } from '../reservations/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'

export type Reader = Pick<Database, 'select' | 'execute'>
export type Row = Record<string, unknown>

export const REPORT_ONLY = "You can't open this report. Ask your GM."

export function requireReport(access: Access, key: ReportKey): void {
  // Each report is behind its module: the trial balance behind finance (stage 5 brick 1).
  requireFeature(access, reportFeature(key))
  if (!REPORTS[key].readers.some((permission) => can(access, permission))) {
    throw new ORPCError('FORBIDDEN', { message: REPORT_ONLY })
  }
}

export const datesError = (message: string) =>
  new ORPCError('BAD_REQUEST', { message, data: { code: 'REPORT_DATES' } })

export const longDate = (date: string) => formatRateDate(date, true)
export const shortDate = (date: string) => formatRateDate(date, false)

// "25–28 Nov", "30 Nov–2 Dec"
export function stayRange(arrival: string, departure: string): string {
  if (arrival.slice(0, 7) === departure.slice(0, 7)) {
    return `${Number(arrival.slice(8))}–${shortDate(departure)}`
  }
  return `${shortDate(arrival)}–${shortDate(departure)}`
}

// "1–30 Nov 2026", "25 Nov 2026"
export function periodLabel(from: string, to: string): string {
  if (from === to) return longDate(from)
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))}–${longDate(to)}`
  if (from.slice(0, 4) === to.slice(0, 4)) return `${shortDate(from)}–${longDate(to)}`
  return `${longDate(from)}–${longDate(to)}`
}

export async function lastClosedDate(
  db: Reader,
  organizationId: string,
  hotel: BookingHotel,
): Promise<string | null> {
  const [close] = await db
    .select({ businessDate: dayCloses.businessDate })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, organizationId),
        eq(dayCloses.propertyId, hotel.id),
        lte(dayCloses.businessDate, hotel.businessDate),
      ),
    )
    .orderBy(desc(dayCloses.businessDate))
    .limit(1)
  return close?.businessDate ?? null
}

export type Dates = {
  date: string | null
  from: string | null
  to: string | null
  latest: string | null
}

// The report's dates: defaults, and the checks each kind of dating needs.
export async function datesOf(
  db: Reader,
  organizationId: string,
  hotel: BookingHotel,
  input: Pick<ReportInput, 'report' | 'date' | 'from' | 'to'>,
): Promise<Dates> {
  const dating = REPORTS[input.report].dating
  const today = hotel.businessDate
  if (dating === 'now') return { date: null, from: null, to: null, latest: null }
  // A ledger month: `date` is any day of it; the period is the whole month.
  if (dating === 'month') {
    const month = (input.date ?? today).slice(0, 7)
    if (`${month}-01` > today)
      throw datesError(`Pick ${longDate(today)}'s month or an earlier one.`)
    return { date: null, from: monthFirstDay(month), to: monthLastDay(month), latest: today }
  }
  if (dating === 'day') return { date: input.date ?? today, from: null, to: null, latest: null }
  if (dating === 'night') {
    const date = input.date ?? today
    if (date > today) {
      throw datesError(`Tonight (${longDate(today)}) is the latest night this report can show.`)
    }
    return { date, from: null, to: null, latest: today }
  }
  const closed = await lastClosedDate(db, organizationId, hotel)
  if (dating === 'closed_day') {
    const date = input.date ?? closed ?? today
    if (date > today) throw datesError(`Pick ${longDate(today)} or an earlier date.`)
    return { date, from: null, to: null, latest: today }
  }
  const latest = dating === 'closed_period' ? (closed ?? today) : today
  const to = input.to ?? latest
  // The last 30 days by default: the month to date is a single day on the 1st.
  const from = input.from ?? addDays(to, -(DEFAULT_REPORT_DAYS - 1))
  if (from > to) throw datesError('The start of the period is after its end.')
  if (nightsBetween(from, to) + 1 > MAX_REPORT_DAYS) {
    throw datesError(`Pick a period of ${MAX_REPORT_DAYS} days or less.`)
  }
  if (to > today) throw datesError(`Pick ${longDate(today)} or an earlier date.`)
  return { date: null, from, to, latest: today }
}

export async function reportHotel(
  db: Reader,
  access: Access,
  input: Pick<ReportInput, 'report' | 'propertyId'>,
): Promise<BookingHotel> {
  requireReport(access, input.report)
  return readBookingHotel(db, access, input.propertyId)
}

// --- Building the view --------------------------------------------------------------------------

export const col = (key: string, label: string, kind: ReportColumn['kind'] = 'text') => ({
  key,
  label,
  kind,
})

export const row = (
  cells: Record<string, string | null>,
  extra: Partial<Pick<ReportRow, 'tone' | 'reservationId'>> = {},
): ReportRow => ({ cells, tone: extra.tone ?? null, reservationId: extra.reservationId ?? null })

export function table(
  columns: ReportColumn[],
  rows: ReportRow[],
  options: { title?: string; total?: Record<string, string | null> | null; empty: string },
): ReportTable {
  return {
    title: options.title ?? null,
    columns,
    rows: rows.slice(0, MAX_REPORT_ROWS),
    total: options.total ?? null,
    empty: options.empty,
  }
}

export type Body = Pick<ReportView, 'figures' | 'tables' | 'notes' | 'source' | 'empty'> & {
  truncated?: boolean
  // The P&L's scope and account detail's account (Stage 5 brick 2).
  companyWide?: boolean
  canCompanyWide?: boolean
  account?: ReportView['account']
  // The tax return shown and the others of the company's month (Stage 5 brick 8).
  taxReturn?: ReportView['taxReturn']
}

export function viewOf(
  key: ReportKey,
  hotel: BookingHotel,
  dates: Dates,
  body: Body,
  options: { foreignOnly?: boolean; title?: string } = {},
): ReportView {
  return {
    report: key,
    title: options.title ?? REPORTS[key].label,
    hotel: {
      id: hotel.id,
      name: hotel.name,
      entityId: hotel.entityId,
      entityName: hotel.entityName,
      businessDate: hotel.businessDate,
      timeZone: hotel.timeZone,
    },
    date: dates.date,
    from: dates.from,
    to: dates.to,
    latest: dates.latest,
    foreignOnly: options.foreignOnly ?? false,
    companyWide: body.companyWide ?? false,
    canCompanyWide: body.canCompanyWide ?? false,
    account: body.account ?? null,
    taxReturn: body.taxReturn ?? null,
    figures: body.figures,
    tables: body.tables,
    notes: body.notes,
    source: body.source,
    empty: body.empty,
    truncated: body.truncated ?? body.tables.some((t) => t.rows.length >= MAX_REPORT_ROWS),
    generatedAt: new Date().toISOString(),
  }
}

export const LIVE_SOURCE = (hotel: BookingHotel) =>
  `Live · business date ${longDate(hotel.businessDate)}`

// Every date of a period, in order.
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

export async function rows<T extends Row>(
  db: Pick<Database, 'execute'>,
  query: Parameters<Database['execute']>[0],
): Promise<T[]> {
  return (await db.execute(query)).rows as T[]
}

export const text = (value: unknown) =>
  value === null || value === undefined ? null : String(value)
