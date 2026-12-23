// Finance (spec: "More lookups"): money in by payment method for a period (from night audit's day
// closes, as the Revenue report reads them), bills owed to suppliers and when due, payments not yet
// matched, and whether night audit closed each day. Each part needs its own module and read
// permission (the page it comes from); a part the person can't see is left out and named.
import { BILL_READERS, dec, type Permission, toAmount } from '@vento/shared'
import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm'
import { dayCloses } from '../../db/schema/night-audit.ts'
import { properties } from '../../db/schema/tenancy.ts'
import { matchingSummary } from '../../matching/read.ts'
import { listBills } from '../../payables/bill-view.ts'
import { type Close, sumCloses } from '../../reports/closes.ts'
import { datesBetween } from '../../reports/context.ts'
import { naira } from '../figures.ts'
import { type Period, type Scope, ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { allows, capped, hotelLink, linkTo } from './common.ts'

const MONEY_IN: readonly Permission[] = ['leakage.view']
const MATCHING: readonly Permission[] = ['payment.match', 'leakage.view']
const AUDIT: readonly Permission[] = ['night_audit.run', 'leakage.view']
const NO_ACCESS = (part: string) => `You don't have access to ${part}.`

async function closesOf(ctx: ToolContext, ids: string[], period: Period) {
  if (ids.length === 0) return []
  return (await ctx.db
    .select({
      propertyId: dayCloses.propertyId,
      businessDate: dayCloses.businessDate,
      closedAt: dayCloses.closedAt,
      closedByName: dayCloses.closedByName,
      figures: dayCloses.figures,
    })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, ctx.access.organizationId),
        inArray(dayCloses.propertyId, ids),
        gte(dayCloses.businessDate, period.from),
        lte(dayCloses.businessDate, period.to),
      ),
    )
    .orderBy(asc(dayCloses.businessDate))) as (Close & { propertyId: string })[]
}

function moneyIn(closes: Close[]) {
  const sum = sumCloses(closes)
  return {
    daysClosed: closes.length,
    received: naira(toAmount(sum.received)),
    refunded: naira(toAmount(sum.refunded)),
    byMethod: [...sum.methods.entries()]
      .sort(([, a], [, z]) => z.in.comparedTo(a.in))
      .map(([method, m]) => ({ method, in: naira(toAmount(m.in)), payments: m.count })),
  }
}

async function supplierBills(ctx: ToolContext, scope: Scope) {
  const list = await listBills(ctx.db, ctx.access, {
    ...(scope.propertyId ? { propertyId: scope.propertyId } : {}),
    view: 'to_pay',
    pageSize: 100,
  })
  const rows = [...list.items].sort((a, z) => a.dueDate.localeCompare(z.dueDate))
  const owed = rows.reduce((sum, b) => sum.plus(b.open), dec('0'))
  const first = capped(
    rows.map((b) => ({
      supplier: b.supplierName,
      hotel: b.hotelName,
      due: b.dueDate,
      owed: naira(b.open),
      overdue: b.overdue,
    })),
  )
  return {
    billsToPay: list.total,
    owed: list.total > rows.length ? null : naira(toAmount(owed)),
    dueThisWeek: { bills: list.dueThisWeek.count, amount: naira(list.dueThisWeek.amount) },
    overdue: { bills: list.overdue.count, amount: naira(list.overdue.amount) },
    soonestDue: first.items,
    more: Math.max(0, list.total - first.items.length),
  }
}

export async function moneyAndAudit(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  const { access } = ctx
  const desk = access.features.includes('front_desk')
  const payables = access.features.includes('finance')
  if (!desk && !payables) throw new ScopeProblem("You don't have finance in Vento.")
  const sees = {
    moneyIn: desk && allows(access, MONEY_IN),
    matching: desk && allows(access, MATCHING),
    audit: desk && allows(access, AUDIT),
    // Bills can't be read on a shared device's PIN sign-in.
    bills: payables && !access.deviceId && allows(access, BILL_READERS),
  }
  if (!Object.values(sees).some(Boolean)) throw new ScopeProblem(NO_ACCESS('finance'))
  const ids = scope.hotels.map((h) => h.id)
  const [closes, starts] = await Promise.all([
    sees.moneyIn || sees.audit ? closesOf(ctx, ids, period) : [],
    ids.length
      ? ctx.db
          .select({ id: properties.id, liveSince: properties.liveSince })
          .from(properties)
          .where(
            and(eq(properties.organizationId, access.organizationId), inArray(properties.id, ids)),
          )
      : [],
  ])
  const liveSince = new Map(starts.map((s) => [s.id, s.liveSince]))
  const hotels = await Promise.all(
    scope.hotels.map(async (hotel) => {
      const mine = closes.filter((c) => c.propertyId === hotel.id)
      // Days from going live up to the last one night audit could have closed.
      const since = liveSince.get(hotel.id)
      const closable = since
        ? datesBetween(period.from, period.to).filter((d) => d >= since && d < hotel.businessDate)
        : []
      const closed = new Set(mine.map((c) => c.businessDate))
      const open = capped(closable.filter((d) => !closed.has(d)))
      const matching = sees.matching
        ? await matchingSummary(ctx.db, access, { propertyId: hotel.id })
        : null
      return {
        hotel: hotel.name,
        moneyIn: sees.moneyIn ? moneyIn(mine) : NO_ACCESS('money in'),
        nightAudit: !sees.audit
          ? NO_ACCESS('night audit')
          : !since
            ? 'Not live on Vento yet.'
            : { daysClosed: closed.size, daysNotClosed: open.items, moreNotClosed: open.more },

        paymentsNotMatched: matching
          ? {
              payments: matching.paymentsNotMatched,
              oldestDays: matching.oldestPaymentDays,
              bankLinesToMatch: matching.linesToMatch,
            }
          : NO_ACCESS('payment matching'),
      }
    }),
  )
  const links = [
    ...(sees.moneyIn ? hotelLink('Open Reports', '/reports', scope) : []),
    ...(sees.bills
      ? [linkTo('Open Bills to pay', '/finance/bills', scope, { view: 'to_pay' })]
      : []),
    ...(sees.matching ? hotelLink('Open Matching', '/cash/matching', scope) : []),
  ]
  return {
    output: {
      dates: period.label,
      hotels,
      supplierBills: sees.bills ? await supplierBills(ctx, scope) : NO_ACCESS('supplier bills'),
    },
    links,
  }
}
