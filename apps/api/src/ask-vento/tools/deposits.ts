// Deposits and no-shows (brick 1g, the `deposits` part of reservations_summary): deposits still due
// on upcoming bookings and how many are past their due time (the Reservations page's Deposit due
// filter, reservation readers); no-shows in the period with their penalties charged, waived or still
// to charge; and, for those who read the Deposits page (folio readers), what is held now and what was
// kept as revenue in the period after a no-show or a cancellation. Counts and naira only: never the
// guest, the booking number or a reason typed.
import { dec, toAmount } from '@vento/shared'
import { and, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm'
import { folioPostings, folios } from '../../db/schema/folios.ts'
import { penalties, reservations } from '../../db/schema/reservations.ts'
import { listDeposits } from '../../deposits/list.ts'
import { requireFolioRead } from '../../folios/context.ts'
import { requireReservationRead } from '../../reservations/context.ts'
import { depositLeftSql } from '../../reservations/paid.ts'
import { naira } from '../figures.ts'
import { type Period, type Scope, ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, hotelLink, hoursSince, inBatches, linkTo, passes } from './common.ts'

const n = sql<number>`count(*)::int`
const sumOf = (column: unknown) => sql<string>`coalesce(sum(${column}), 0)::text`

async function depositsDue(ctx: ToolContext, ids: string[]) {
  const now = new Date()
  const rows = await ctx.db
    .select({
      propertyId: reservations.propertyId,
      overdue: sql<boolean>`${reservations.depositDueAt} < ${now.toISOString()}::timestamptz`,
      count: n,
      left: sumOf(sql`${depositLeftSql}::numeric`),
      oldestDueAt: sql<Date | null>`min(${reservations.depositDueAt})`,
    })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, ctx.access.organizationId),
        inArray(reservations.propertyId, ids),
        inArray(reservations.status, ['confirmed', 'tentative']),
        isNotNull(depositLeftSql),
        // Naira deposits only: another currency is never added to naira.
        eq(reservations.currency, 'NGN'),
      ),
    )
    .groupBy(reservations.propertyId, sql`2`)
  return { rows, now }
}

async function noShowsIn(ctx: ToolContext, ids: string[], period: Period) {
  const mine = (t: typeof reservations | typeof penalties) =>
    and(eq(t.organizationId, ctx.access.organizationId), inArray(t.propertyId, ids))
  const [counted, fees] = await Promise.all([
    ctx.db
      .select({ propertyId: reservations.propertyId, count: n })
      .from(reservations)
      .where(
        and(
          mine(reservations),
          eq(reservations.status, 'no_show'),
          gte(reservations.endedOnBusinessDate, period.from),
          lte(reservations.endedOnBusinessDate, period.to),
        ),
      )
      .groupBy(reservations.propertyId),
    ctx.db
      .select({
        propertyId: penalties.propertyId,
        status: penalties.status,
        count: n,
        amount: sumOf(penalties.amount),
      })
      .from(penalties)
      .where(
        and(
          mine(penalties),
          eq(penalties.kind, 'no_show'),
          eq(penalties.currency, 'NGN'),
          gte(penalties.businessDate, period.from),
          lte(penalties.businessDate, period.to),
        ),
      )
      .groupBy(penalties.propertyId, penalties.status),
  ])
  return { counted, fees }
}

// Deposits kept as revenue in the period (the Forfeit charge, moves and reversals netted), by
// whether the booking was a no-show or cancelled.
async function keptIn(ctx: ToolContext, ids: string[], period: Period) {
  return ctx.db
    .select({
      propertyId: folioPostings.propertyId,
      after: reservations.status,
      amount: sumOf(folioPostings.gross),
      bookings: sql<number>`count(distinct ${folios.reservationId})::int`,
    })
    .from(folioPostings)
    .innerJoin(folios, eq(folios.id, folioPostings.folioId))
    .innerJoin(reservations, eq(reservations.id, folios.reservationId))
    .where(
      and(
        eq(folioPostings.organizationId, ctx.access.organizationId),
        inArray(folioPostings.propertyId, ids),
        eq(folioPostings.chargeCode, 'deposit_forfeited'),
        gte(folioPostings.businessDate, period.from),
        lte(folioPostings.businessDate, period.to),
      ),
    )
    .groupBy(folioPostings.propertyId, reservations.status)
}

const total = (rows: readonly { amount: string }[]) =>
  naira(toAmount(rows.reduce((sum, r) => sum.plus(r.amount), dec('0'))))

export async function depositsAndNoShows(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  if (!ctx.access.features.includes('front_desk')) {
    throw new ScopeProblem("You don't have deposits in Vento.")
  }
  const bookings = passes(ctx.access, requireReservationRead)
  const money = passes(ctx.access, requireFolioRead)
  if (!bookings && !money) throw new ScopeProblem("You don't have access to deposits.")
  const ids = scope.hotels.map((h) => h.id)
  const closedBookings = "You don't have access to reservations."
  const [due, shows, kept, held] = await Promise.all([
    bookings && ids.length ? depositsDue(ctx, ids) : null,
    bookings && ids.length ? noShowsIn(ctx, ids, period) : null,
    money && ids.length ? keptIn(ctx, ids, period) : null,
    money
      ? inBatches(scope.hotels, (h) =>
          listDeposits(ctx.db, ctx.access, {
            propertyId: h.id,
            segment: 'all',
            page: 1,
            pageSize: 1,
          }),
        )
      : null,
  ])
  const hotels = capped(
    scope.hotels.map((h, i) => {
      const dueRows = due?.rows.filter((r) => r.propertyId === h.id) ?? []
      const overdue = dueRows.find((r) => r.overdue)
      const fees = shows?.fees.filter((f) => f.propertyId === h.id) ?? []
      const fee = (status: string) => fees.filter((f) => f.status === status)
      const keptRows = kept?.filter((k) => k.propertyId === h.id) ?? []
      const keptAfter = (status: string) => keptRows.filter((k) => k.after === status)
      const stats = held?.[i]?.stats
      return {
        hotel: h.name,
        depositsDue: due
          ? {
              bookings: dueRows.reduce((sum, r) => sum + r.count, 0),
              stillToPay: total(dueRows.map((r) => ({ amount: r.left }))),
              pastDueTime: overdue?.count ?? 0,
              pastDueAmount: naira(toAmount(overdue?.left ?? '0')),
              longestPastDueHours:
                overdue?.oldestDueAt && due
                  ? hoursSince(new Date(overdue.oldestDueAt), due.now)
                  : null,
            }
          : closedBookings,
        noShows: shows
          ? {
              count: shows.counted.find((c) => c.propertyId === h.id)?.count ?? 0,
              penaltiesCharged: total(fee('charged')),
              penaltiesWaived: total(fee('waived')),
              penaltiesStillToCharge: total(fee('to_charge')),
            }
          : closedBookings,
        depositsHeldNow: stats
          ? {
              held: naira(stats.held),
              folios: stats.count,
              waitingForRefundOrForfeit: stats.needsDecision,
            }
          : "You don't have access to the Deposits page.",
        keptAsRevenue: kept
          ? {
              afterNoShow: total(keptAfter('no_show')),
              noShowBookings: keptAfter('no_show').reduce((s, k) => s + k.bookings, 0),
              afterCancellation: total(keptAfter('cancelled')),
              cancelledBookings: keptAfter('cancelled').reduce((s, k) => s + k.bookings, 0),
            }
          : "You don't have access to the Deposits page.",
      }
    }),
  )
  const withDue = (due?.rows ?? []).map((r) => r.propertyId)
  const withHeld = scope.hotels.filter((_, i) => (held?.[i]?.stats.count ?? 0) > 0).map((h) => h.id)
  return {
    output: {
      dates: period.label,
      note: 'Deposits due and held are as of now; no-shows and deposits kept are for the dates.',
      hotels: hotels.items,
      moreHotels: hotels.more,
    },
    links: [
      ...(withDue.length
        ? [linkTo('Open Reservations, deposit due', '/reservations', scope, { depositDue: 'true' })]
        : []),
      ...hotelLink('Open Deposits', '/cash/deposits', scope, {}, withHeld),
    ],
    empty: withDue.length === 0 && withHeld.length === 0,
  }
}
