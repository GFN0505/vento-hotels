// Profit and loss (owner, 23 Dec 2026: "Vento does not record profit?"): sales, costs and profit for
// a period by hotel and in total, with the same dates last year, from the Finance overview's own
// profitAndLoss (the posted ledger lines on income and expense accounts, opening balances left
// out). Gated as that page is (requireOverview: the finance switch, a personal sign-in, finance,
// the owner or the GM) and its tiles (the ledger or the P&L report). The ledger posts at night
// audit, so the result says when the books aren't complete for the period, and the model mustn't
// call a partial figure the profit.
import { dec } from '@vento/shared'
import {
  inView,
  lastClosed,
  PNL_READERS,
  type PnlScope,
  profitAndLoss,
  requireOverview,
} from '../../finance-overview/overview.ts'
import { naira } from '../figures.ts'
import { type Period, type Scope, ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { allows, capped, guard, inBatches, linkTo } from './common.ts'

// The same day a year before (29 February goes to the 28th).
export function yearBefore(date: string): string {
  const year = String(Number(date.slice(0, 4)) - 1)
  const day = date.slice(5) === '02-29' ? '02-28' : date.slice(5)
  return `${year}-${day}`
}

// The overview's period shape, with last year where the overview has last month.
const periodFor = (period: Period) => ({
  month: period.to.slice(0, 7),
  from: period.from,
  to: period.to,
  wholeMonth: false,
  previous: {
    month: yearBefore(period.to).slice(0, 7),
    from: yearBefore(period.from),
    to: yearBefore(period.to),
  },
})

type Pnl = Awaited<ReturnType<typeof profitAndLoss>>

// What makes a figure not the period's profit yet, in words the model can repeat.
function gapsOf(pnl: Pnl, upTo: string | null, period: Period): string[] {
  const gaps: string[] = []
  if (!pnl.posted) gaps.push('Nothing is posted to the books for these dates.')
  if (pnl.posted && upTo !== null && upTo < period.to) {
    gaps.push(`The books are posted at night audit, so they run only to ${upTo}.`)
  }
  if (pnl.suspense) {
    gaps.push(`${naira(pnl.suspense.amount)} of sales is held in Suspense, not counted yet.`)
  }
  if (pnl.missing.wages) gaps.push('No wages are posted for these dates.')
  if (pnl.missing.costOfSales) gaps.push('No cost of food and drink is posted for these dates.')
  if (pnl.openingLeftOut) gaps.push('Opening balances dated in these months are left out.')
  return gaps
}

const figuresOf = (pnl: Pnl) => ({
  sales: naira(pnl.current.moneyIn),
  costs: naira(pnl.current.moneyOut),
  profit: naira(pnl.current.profit),
  lastYear: pnl.previousPosted
    ? {
        sales: naira(pnl.previous.moneyIn),
        costs: naira(pnl.previous.moneyOut),
        profit: naira(pnl.previous.profit),
      }
    : null,
})

export async function profitAndLossOf(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  const { access, db } = ctx
  if (!access.features.includes('finance'))
    throw new ScopeProblem("You don't have finance in Vento.")
  guard(access, 'profit and loss', requireOverview)
  if (!allows(access, PNL_READERS))
    throw new ScopeProblem("You don't have access to profit and loss.")
  const view = await inView(db, access, scope.propertyId)
  const dates = periodFor(period)
  const org = access.organizationId
  const hotels = view.hotels.filter((h) => scope.hotels.some((s) => s.id === h.id))
  const perHotel = await inBatches(hotels, async (hotel) => {
    const one: PnlScope = { entityIds: [hotel.entityId], hotelIds: [hotel.id], wholeEntities: [] }
    const [pnl, upTo] = await Promise.all([
      profitAndLoss(db, org, one, dates),
      lastClosed(db, org, [hotel.id]),
    ])
    const row = { hotel: hotel.name, ...figuresOf(pnl), notComplete: gapsOf(pnl, upTo, period) }
    return { profit: pnl.current.profit, row }
  })
  // The total as the overview adds it: for All hotels, a whole company's lines with no hotel too.
  const all: PnlScope = {
    entityIds: view.companies.map((c) => c.id),
    hotelIds: hotels.map((h) => h.id),
    wholeEntities: scope.propertyId
      ? []
      : view.companies.filter((c) => c.wholeCompany).map((c) => c.id),
  }
  const [total, upTo] = await Promise.all([
    profitAndLoss(db, org, all, dates),
    lastClosed(db, org, all.hotelIds),
  ])
  // Most profitable first.
  const listed = capped(
    [...perHotel].sort((a, z) => dec(z.profit).comparedTo(a.profit)).map((h) => h.row),
  )
  const gaps = gapsOf(total, upTo, period)
  return {
    output: {
      hotels: scope.name,
      dates: period.label,
      lastYearDates: `${dates.previous.from} to ${dates.previous.to}`,
      total: figuresOf(total),
      // Empty when the books are complete for the period: otherwise say the profit isn't final.
      notComplete: gaps,
      byHotel: listed.items,
      moreHotels: listed.more,
      ...(all.wholeEntities.length ? { totalIncludesCompanyLinesWithNoHotel: true } : {}),
    },
    links: [linkTo('Open Finance overview', '/finance', scope)],
  }
}
