// Restaurant and bar (spec: "More lookups"): sales in a period by outlet, before taxes as the Revenue
// report gives them (each settled bill's net, worked out when it was printed: line totals include
// taxes and service charge), the best and worst sellers by quantity, the bills open now and
// room-service orders, from the checks the POS writes. Read by whoever reads the Revenue report
// (there's no POS sales report of its own; POS menu readers such as waiters don't see sales). No
// guest or room guest name, no line notes. Beside the bills: food and drink revenue on the closed
// days, as the Revenue report gives it (department food and beverage of each day close), so food
// charged at the desk and breakfast in room rates count even when no POS bill was settled.
import { dec, type Permission, REPORTS, toAmount } from '@vento/shared'
import { and, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { dayCloses } from '../../db/schema/night-audit.ts'
import { posCheckLines, posChecks, posOutlets } from '../../db/schema/pos.ts'
import { naira } from '../figures.ts'
import type { Period, Scope } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { gate, hotelLink } from './common.ts'

const SETTLED = ['paid', 'posted_to_room']
export const POS_SALES_READERS: readonly Permission[] = REPORTS.revenue.readers
const SELLERS = 5
const FOOD_AND_DRINK = ['food', 'beverage']
const WHERE: Record<string, string> = {
  pos: 'Restaurant and bar bills charged to rooms',
  desk: 'Charged at the front desk',
  room_night: 'Breakfast in room rates',
}

export async function restaurantAndBar(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  gate(ctx.access, {
    area: 'restaurant and bar',
    feature: 'restaurant_pos',
    readers: POS_SALES_READERS,
  })
  const ids = scope.hotels.map((h) => h.id)
  if (ids.length === 0) return { output: { hotels: scope.name, dates: period.label }, links: [] }
  const org = eq(posChecks.organizationId, ctx.access.organizationId)
  const settled = and(
    org,
    inArray(posChecks.propertyId, ids),
    inArray(posChecks.status, SETTLED),
    gte(posChecks.businessDate, period.from),
    lte(posChecks.businessDate, period.to),
  )
  const sold = and(settled, isNull(posCheckLines.voidedAt), isNull(posCheckLines.compedAt))
  const lines = ctx.db
    .select({
      propertyId: posChecks.propertyId,
      outlet: posOutlets.name,
      sales: sql<string>`coalesce(sum((${posChecks.taxes} ->> 'net')::numeric), 0)::text`,
      bills: sql<number>`count(*)::int`,
      noBreakdown: sql<number>`count(*) filter (where ${posChecks.taxes} is null)::int`,
      roomOrders: sql<number>`count(*) filter (where ${posOutlets.kind} = 'room_service' or ${posChecks.roomId} is not null)::int`,
    })
    .from(posChecks)
    .innerJoin(posOutlets, eq(posOutlets.id, posChecks.outletId))
    .where(settled)
    .groupBy(posChecks.propertyId, posOutlets.name)
  const items = ctx.db
    .select({
      item: posCheckLines.name,
      quantity: sql<number>`sum(${posCheckLines.quantity})::int`,
    })
    .from(posCheckLines)
    .innerJoin(posChecks, eq(posChecks.id, posCheckLines.checkId))
    .where(sold)
    .groupBy(posCheckLines.name)
  const open = ctx.db
    .select({ propertyId: posChecks.propertyId, n: sql<number>`count(*)::int` })
    .from(posChecks)
    .where(
      and(
        org,
        inArray(posChecks.propertyId, ids),
        or(eq(posChecks.status, 'open'), eq(posChecks.status, 'billed')),
      ),
    )
    .groupBy(posChecks.propertyId)
  const closed = ctx.db
    .select({
      where: sql<string>`r ->> 'source'`,
      net: sql<string>`sum((r ->> 'net')::numeric)::text`,
      days: sql<number>`count(distinct (${dayCloses.propertyId}, ${dayCloses.businessDate}))::int`,
    })
    .from(dayCloses)
    .innerJoin(sql`jsonb_array_elements(${dayCloses.figures} -> 'revenue') as r`, sql`true`)
    .where(
      and(
        eq(dayCloses.organizationId, ctx.access.organizationId),
        inArray(dayCloses.propertyId, ids),
        gte(dayCloses.businessDate, period.from),
        lte(dayCloses.businessDate, period.to),
        inArray(sql<string>`r ->> 'department'`, FOOD_AND_DRINK),
      ),
    )
    .groupBy(sql`r ->> 'source'`)
  const [byOutlet, byItem, openNow, revenue] = await Promise.all([lines, items, open, closed])
  const revenueTotal = revenue.reduce((sum, r) => sum.plus(r.net), dec('0'))
  const name = new Map(scope.hotels.map((h) => [h.id, h.name]))
  const ranked = [...byItem].sort((a, z) => z.quantity - a.quantity || a.item.localeCompare(z.item))
  const total = byOutlet.reduce((sum, o) => sum.plus(o.sales), dec('0'))
  return {
    output: {
      hotels: scope.name,
      dates: period.label,
      foodAndDrinkRevenueOnClosedDays: {
        beforeTaxes: naira(toAmount(revenueTotal)),
        byWhere: revenue
          .sort((a, z) => dec(z.net).comparedTo(a.net))
          .map((r) => ({ where: WHERE[r.where] ?? r.where, beforeTaxes: naira(r.net) })),
      },
      posBillsSettled: byOutlet.reduce((sum, o) => sum + o.bills, 0),
      posSalesBeforeTaxes: naira(toAmount(total)),
      billsWithoutTaxBreakdown: byOutlet.reduce((sum, o) => sum + o.noBreakdown, 0),
      byOutlet: byOutlet
        .sort((a, z) => dec(z.sales).comparedTo(a.sales))
        .map((o) => ({
          hotel: name.get(o.propertyId) ?? null,
          outlet: o.outlet,
          salesBeforeTaxes: naira(o.sales),
          bills: o.bills,
        })),
      roomServiceOrders: byOutlet.reduce((sum, o) => sum + o.roomOrders, 0),
      bestSellers: ranked.slice(0, SELLERS).map((i) => ({ item: i.item, sold: i.quantity })),
      worstSellers: ranked
        .slice(-SELLERS)
        .reverse()
        .map((i) => ({ item: i.item, sold: i.quantity })),
      itemsSold: ranked.length,
      billsOpenNow: openNow.reduce((sum, o) => sum + o.n, 0),
    },
    // The hotels with bills, settled in the period or open now.
    links: hotelLink('Open Restaurant and bar', '/pos', scope, {}, [
      ...new Set([...byOutlet, ...openNow].map((o) => o.propertyId)),
    ]),
  }
}
