// Power and generator (owner, 23 Dec 2026): grid, generator and solar for a period by hotel, with
// diesel used and bought, and what the diesel bought cost where the delivery's price was logged,
// from the power log the Power page keeps. Gated as that page is (requireRead: the housekeeping
// switch and power_log.view or power_log.manage). No notes or suppliers' words.
import { dec, toAmount } from '@vento/shared'
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import { powerLogDays } from '../../db/schema/power-log.ts'
import { requireRead } from '../../power-log/context.ts'
import { naira } from '../figures.ts'
import { type Period, type Scope, ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, guard, hotelLink } from './common.ts'

export async function powerAndGenerator(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  if (!ctx.access.features.includes('housekeeping')) {
    throw new ScopeProblem("You don't have the power log in Vento.")
  }
  guard(ctx.access, 'the power log', requireRead)
  const ids = scope.hotels.map((h) => h.id)
  const rows = ids.length
    ? await ctx.db
        .select({
          propertyId: powerLogDays.propertyId,
          days: sql<number>`count(*)::int`,
          grid: sql<string>`sum(${powerLogDays.gridHours})::text`,
          generator: sql<string>`sum(${powerLogDays.generatorHours})::text`,
          solar: sql<string>`sum(${powerLogDays.solarKwh})::text`,
          used: sql<string>`sum(${powerLogDays.dieselUsed})::text`,
          added: sql<string>`sum(${powerLogDays.dieselAdded})::text`,
          cost: sql<string>`coalesce(sum(${powerLogDays.dieselAdded} * ${powerLogDays.pricePerLitre}) filter (where ${powerLogDays.currency} = 'NGN'), 0)::text`,
          unpriced: sql<number>`count(*) filter (where ${powerLogDays.dieselAdded} > 0 and ${powerLogDays.pricePerLitre} is null)::int`,
          // Priced in another currency: left out of the naira cost, counted so the answer says so.
          otherCurrency: sql<number>`count(*) filter (where ${powerLogDays.dieselAdded} > 0 and ${powerLogDays.pricePerLitre} is not null and ${powerLogDays.currency} <> 'NGN')::int`,
        })
        .from(powerLogDays)
        .where(
          and(
            eq(powerLogDays.organizationId, ctx.access.organizationId),
            inArray(powerLogDays.propertyId, ids),
            gte(powerLogDays.businessDate, period.from),
            lte(powerLogDays.businessDate, period.to),
          ),
        )
        .groupBy(powerLogDays.propertyId)
    : []
  const of = new Map(rows.map((r) => [r.propertyId, r]))
  const qty = (v: string) => dec(v).toDecimalPlaces(1).toString()
  const hotels = capped(
    scope.hotels.map((h) => {
      const r = of.get(h.id)
      if (!r) return { hotel: h.name, daysLogged: 0 }
      return {
        hotel: h.name,
        daysLogged: r.days,
        gridHours: qty(r.grid),
        generatorHours: qty(r.generator),
        solarKwh: qty(r.solar),
        dieselUsedLitres: qty(r.used),
        dieselBoughtLitres: qty(r.added),
        dieselBoughtCost: naira(toAmount(r.cost)),
        ...(r.unpriced ? { deliveriesWithNoPrice: r.unpriced } : {}),
        ...(r.otherCurrency ? { otherCurrencyDeliveries: r.otherCurrency } : {}),
      }
    }),
  )
  return {
    output: { dates: period.label, hotels: hotels.items, moreHotels: hotels.more },
    links: hotelLink('Open Power log', '/maintenance/power', scope, {}, [...of.keys()]),
    empty: of.size === 0,
  }
}
