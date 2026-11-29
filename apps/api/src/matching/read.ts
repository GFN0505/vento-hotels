// The queue's reads (spec: "The queue"): the tiles, Bank lines, Desk payments, Matched, the Find
// sheets' candidates. Every read takes the hotel and checks access; lists come back in the shared
// `{ items, page, pageSize, total }` shape, 50 a page.
import {
  type Candidate,
  type DeskPaymentView,
  daysFrom,
  dec,
  type MatchingSummary,
  type MatchView,
  normaliseReference,
  type Page,
  type StatementLineView,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { receiveHintsFor } from '../city-ledger/receive.ts'
import type { Reader } from '../folios/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import { accountsAt, requireMatchRead } from './context.ts'
import { type HotelPool, hotelPool } from './hotel-pool.ts'
import { idIn, type PoolLine, type PoolPayment } from './pool.ts'
import { matchViews, receiptMatchViews } from './read-matches.ts'
import { classify, sameSource } from './rules.ts'
import { lineView, paymentView } from './views.ts'

type PageInput = { propertyId: string; page: number; pageSize: number; search?: string | undefined }

const pageOf = <T>(items: T[], input: PageInput): Page<T> => ({
  items: items.slice((input.page - 1) * input.pageSize, input.page * input.pageSize),
  page: input.page,
  pageSize: input.pageSize,
  total: items.length,
})

// Guest, booking, amount, reference or sender.
function matches(search: string | undefined, texts: (string | null)[], amount: string): boolean {
  const query = search?.trim()
  if (!query) return true
  const digits = query.replace(/[₦,\s]/g, '')
  if (/^\d+(\.\d{1,2})?$/.test(digits) && dec(digits).equals(amount)) return true
  const wanted = normaliseReference(query)
  return texts.some((text) => text !== null && normaliseReference(text).includes(wanted))
}

const lineMatches = (line: PoolLine, search?: string) =>
  matches(search, [line.narration, line.reference, line.rrn], line.amount)
const paymentMatches = (payment: PoolPayment, search?: string) =>
  matches(
    search,
    [payment.guestName, payment.reservationNumber, payment.reference, payment.senderName],
    payment.amount,
  )

export async function matchingSummary(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<MatchingSummary> {
  requireMatchRead(access)
  const pool = await hotelPool(db, access, input.propertyId)
  const { hotel } = pool
  const ages = pool.own.map((p) => daysFrom(p.businessDate, hotel.businessDate))
  const lineAges = pool.lines.map((l) => daysFrom(l.date, hotel.businessDate))
  const flag = pool.settings.flagAfterDays
  const accounts = accountsAt(pool.uses, hotel.id)
  const [counts] = await db
    .execute<{ matched_today: number; imported: boolean }>(sql`
      select
        (select count(*)::int from payment_matches m where m.organization_id = ${access.organizationId}::uuid
          and m.property_id = ${hotel.id}::uuid and m.unmatched_at is null
          and m.business_date = ${hotel.businessDate}::date) as matched_today,
        exists (select 1 from import_jobs j where j.organization_id = ${access.organizationId}::uuid
          and j.status in ('applied', 'undone')
          and (j.property_id = ${hotel.id}::uuid or ${idIn('j.bank_account_id', accounts)})) as imported`)
    .then((r) => r.rows)
  return {
    hotel: {
      id: hotel.id,
      name: hotel.name,
      businessDate: hotel.businessDate,
      archived: hotel.archived,
    },
    linesToMatch: pool.lines.length,
    paymentsNotMatched: pool.own.length,
    oldestPaymentDays: ages.length ? Math.max(0, ...ages) : null,
    over: [...ages, ...lineAges].filter((days) => days > flag).length,
    matchedToday: counts?.matched_today ?? 0,
    flagAfterDays: flag,
    neverImported: !counts?.imported,
    can: {
      match: can(access, 'payment.match') && !hotel.archived,
      import: can(access, 'payment.match') && !access.deviceId && !hotel.archived,
    },
  }
}

export async function listLines(
  db: Reader,
  access: Access,
  input: PageInput,
): Promise<Page<StatementLineView>> {
  requireMatchRead(access)
  const pool = await hotelPool(db, access, input.propertyId)
  const shown = pool.lines.filter((line) => lineMatches(line, input.search))
  const page = pageOf(shown, input)
  // Brick 12: Receive to city ledger and its suggestion, for the page's lines only.
  const hints = await receiveHintsFor(db, access, page.items, pool.hotel.archived)
  return {
    ...page,
    items: page.items.map((line) =>
      lineView(line, pool.view, pool.suggest.forLine(line), hints.get(line.id)),
    ),
  }
}

export async function listPayments(
  db: Reader,
  access: Access,
  input: PageInput,
): Promise<Page<DeskPaymentView>> {
  requireMatchRead(access)
  const pool = await hotelPool(db, access, input.propertyId)
  const items = pool.own
    .filter((payment) => paymentMatches(payment, input.search))
    .map((payment) => paymentView(payment, pool.view, pool.suggest.forPayment(payment)))
  return pageOf(items, input)
}

const omitSuggestion = <T extends { suggestion: unknown }>({ suggestion: _s, ...rest }: T) => rest

// The Find sheets: for a line, the unmatched desk payments of its account (or its hotel's
// terminals) at hotels the member can access, nearest amount and date first; for a payment, the
// lines it could match.
export async function candidates(
  db: Reader,
  access: Access,
  input: {
    propertyId: string
    lineId?: string | undefined
    paymentId?: string | undefined
    search?: string | undefined
  },
): Promise<{ items: Candidate[] }> {
  requireMatchRead(access)
  const pool = await hotelPool(db, access, input.propertyId)
  if (input.lineId) return { items: forLine(pool, input.lineId, input.search) }
  if (input.paymentId) return { items: forPayment(pool, input.paymentId, input.search) }
  return { items: [] }
}

const nearness = (lineAmount: string, paymentAmount: string, days: number) =>
  dec(lineAmount).minus(paymentAmount).abs().toNumber() * 1000 + Math.abs(days)

function forLine(pool: HotelPool, lineId: string, search?: string): Candidate[] {
  const line = pool.lines.find((l) => l.id === lineId)
  if (!line) return []
  return pool.payments
    .filter((payment) => sameSource(line, payment, true) && paymentMatches(payment, search))
    .map((payment) => {
      const days = daysFrom(payment.businessDate, line.date)
      const split = pool.suggest.splitOf(payment)
      return {
        confidence:
          classify(line, payment, pool.rules) ??
          (split?.some((l) => l.id === line.id) ? 'medium_split' : 'none'),
        payment: omitSuggestion(paymentView(payment, pool.view, null)),
        line: null,
        withLineIds: split?.some((l) => l.id === line.id)
          ? split.map((l) => l.id).filter((id) => id !== line.id)
          : [],
        daysApart: days,
        sort: nearness(line.amount, payment.amount, days),
      }
    })
    .sort((a, b) => a.sort - b.sort)
    .slice(0, 50)
    .map(({ sort: _sort, ...rest }) => rest)
}

function forPayment(pool: HotelPool, paymentId: string, search?: string): Candidate[] {
  const payment = pool.payments.find((p) => p.id === paymentId)
  if (!payment) return []
  const split = pool.suggest.splitOf(payment)
  return pool.lines
    .filter((line) => sameSource(line, payment, true) && lineMatches(line, search))
    .map((line) => {
      const days = daysFrom(payment.businessDate, line.date)
      const inSplit = split?.some((l) => l.id === line.id) ?? false
      return {
        confidence: classify(line, payment, pool.rules) ?? (inSplit ? 'medium_split' : 'none'),
        payment: null,
        line: omitSuggestion(lineView(line, pool.view, null)),
        withLineIds: inSplit ? (split ?? []).map((l) => l.id).filter((id) => id !== line.id) : [],
        daysApart: days,
        sort: nearness(line.amount, payment.amount, days),
      }
    })
    .sort((a, b) => a.sort - b.sort)
    .slice(0, 50)
    .map(({ sort: _sort, ...rest }) => rest)
}

export async function listMatched(
  db: Reader,
  access: Access,
  input: PageInput & { from?: string | undefined; to?: string | undefined },
): Promise<Page<MatchView>> {
  requireMatchRead(access)
  const pool = await hotelPool(db, access, input.propertyId)
  const from = input.from ?? pool.hotel.businessDate
  const to = input.to ?? from
  const [desk, received] = await Promise.all([
    matchViews(
      db,
      access,
      sql`m.property_id = ${pool.hotel.id}::uuid and m.unmatched_at is null
        and m.business_date between ${from}::date and ${to}::date`,
    ),
    // Brick 12: lines received to a corporate account at this hotel (Unmatch isn't offered).
    receiptMatchViews(db, access, pool.hotel.id, from, to),
  ])
  const items = [...desk, ...received]
    .sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at < b.at ? 1 : -1))
    .filter((m) => matches(input.search, [m.guestName, m.reservationNumber], m.amount))
  return pageOf(items, input)
}
