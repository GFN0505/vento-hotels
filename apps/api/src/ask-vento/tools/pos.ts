// Restaurant and bar (spec: "More lookups"): settled sales in a period by outlet (bills paid or
// charged to a room; voided and comped lines left out), the best and worst sellers by quantity, the
// bills open now and room-service orders, from the checks the POS writes. No guest or room guest
// name, no line notes.
import { dec, POS_MENU_READERS, toAmount } from '@vento/shared'
import { and, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { posCheckLines, posChecks, posOutlets } from '../../db/schema/pos.ts'
import { naira } from '../figures.ts'
import type { Period, Scope } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { gate, hotelLink } from './common.ts'

const SETTLED = ['paid', 'posted_to_room']
const SELLERS = 5

export async function restaurantAndBar(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  gate(ctx.access, {
    area: 'restaurant and bar',
    feature: 'restaurant_pos',
    readers: POS_MENU_READERS,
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
      outlet: posOutlets.name,
      kind: posOutlets.kind,
      sales: sql<string>`coalesce(sum(${posCheckLines.lineTotal}), 0)::text`,
      bills: sql<number>`count(distinct ${posChecks.id})::int`,
      roomOrders: sql<number>`count(distinct ${posChecks.id}) filter (where ${posOutlets.kind} = 'room_service' or ${posChecks.roomId} is not null)::int`,
    })
    .from(posCheckLines)
    .innerJoin(posChecks, eq(posChecks.id, posCheckLines.checkId))
    .innerJoin(posOutlets, eq(posOutlets.id, posChecks.outletId))
    .where(sold)
    .groupBy(posOutlets.name, posOutlets.kind)
  const items = ctx.db
    .select({
      item: posCheckLines.name,
      quantity: sql<number>`sum(${posCheckLines.quantity})::int`,
      sales: sql<string>`sum(${posCheckLines.lineTotal})::text`,
    })
    .from(posCheckLines)
    .innerJoin(posChecks, eq(posChecks.id, posCheckLines.checkId))
    .where(sold)
    .groupBy(posCheckLines.name)
  const open = ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(posChecks)
    .where(
      and(
        org,
        inArray(posChecks.propertyId, ids),
        or(eq(posChecks.status, 'open'), eq(posChecks.status, 'billed')),
      ),
    )
  const [byOutlet, byItem, [openNow]] = await Promise.all([lines, items, open])
  const ranked = [...byItem].sort((a, z) => z.quantity - a.quantity || a.item.localeCompare(z.item))
  const total = byOutlet.reduce((sum, o) => sum.plus(o.sales), dec('0'))
  return {
    output: {
      hotels: scope.name,
      dates: period.label,
      sales: naira(toAmount(total)),
      byOutlet: byOutlet
        .sort((a, z) => dec(z.sales).comparedTo(a.sales))
        .map((o) => ({ outlet: o.outlet, sales: naira(o.sales), bills: o.bills })),
      roomServiceOrders: byOutlet.reduce((sum, o) => sum + o.roomOrders, 0),
      bestSellers: ranked.slice(0, SELLERS).map((i) => ({ item: i.item, sold: i.quantity })),
      worstSellers: ranked
        .slice(-SELLERS)
        .reverse()
        .map((i) => ({ item: i.item, sold: i.quantity })),
      itemsSold: ranked.length,
      billsOpenNow: openNow?.n ?? 0,
    },
    links: hotelLink('Open Restaurant and bar', '/pos', scope),
  }
}
