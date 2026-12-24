// Minibar (brick 1g, the `minibar` part of restaurant_and_bar): minibar charged to rooms in a period
// by business date (charges less reversals, before and after taxes), the rooms charged, and the
// late charges for guests who had already left (open, collected, written off) as the front desk
// resolves them. Gated as the minibar is (the housekeeping switch), with the naira for those who read
// the Revenue report, like the restaurant's sales. No guest, room number or item typed at the desk.
import { dec, toAmount } from '@vento/shared'
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import { folioPostings } from '../../db/schema/folios.ts'
import { lateCharges } from '../../db/schema/minibar.ts'
import { requireLate } from '../../minibar/context.ts'
import { naira } from '../figures.ts'
import type { Period, Scope } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, gate, hotelLink, passes } from './common.ts'
import { POS_SALES_READERS } from './pos.ts'

export async function minibarCharges(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  gate(ctx.access, { area: 'minibar charges', feature: 'housekeeping', readers: POS_SALES_READERS })
  const ids = scope.hotels.map((h) => h.id)
  const seesLate = passes(ctx.access, requireLate)
  const [charged, late] = ids.length
    ? await Promise.all([
        ctx.db
          .select({
            propertyId: folioPostings.propertyId,
            gross: sql<string>`coalesce(sum(${folioPostings.gross}), 0)::text`,
            net: sql<string>`coalesce(sum(${folioPostings.net}), 0)::text`,
            charges: sql<number>`count(*) filter (where ${folioPostings.kind} = 'charge' and ${folioPostings.movedFromId} is null)::int`,
            rooms: sql<number>`count(distinct ${folioPostings.folioId}) filter (where ${folioPostings.kind} = 'charge')::int`,
          })
          .from(folioPostings)
          .where(
            and(
              eq(folioPostings.organizationId, ctx.access.organizationId),
              inArray(folioPostings.propertyId, ids),
              eq(folioPostings.chargeCode, 'minibar'),
              eq(folioPostings.currency, 'NGN'),
              gte(folioPostings.businessDate, period.from),
              lte(folioPostings.businessDate, period.to),
            ),
          )
          .groupBy(folioPostings.propertyId),
        seesLate
          ? ctx.db
              .select({
                propertyId: lateCharges.propertyId,
                status: lateCharges.status,
                count: sql<number>`count(*)::int`,
                total: sql<string>`coalesce(sum(${lateCharges.total}), 0)::text`,
              })
              .from(lateCharges)
              .where(
                and(
                  eq(lateCharges.organizationId, ctx.access.organizationId),
                  inArray(lateCharges.propertyId, ids),
                  gte(lateCharges.businessDate, period.from),
                  lte(lateCharges.businessDate, period.to),
                ),
              )
              .groupBy(lateCharges.propertyId, lateCharges.status)
          : Promise.resolve([]),
      ])
    : [[], []]
  const hotels = capped(
    scope.hotels.map((h) => {
      const c = charged.find((r) => r.propertyId === h.id)
      const mine = late.filter((r) => r.propertyId === h.id)
      const of = (status: string) => {
        const row = mine.find((r) => r.status === status)
        return { count: row?.count ?? 0, total: naira(toAmount(row?.total ?? '0')) }
      }
      return {
        hotel: h.name,
        minibarCharged: naira(toAmount(c?.gross ?? '0')),
        beforeTaxes: naira(toAmount(c?.net ?? '0')),
        charges: c?.charges ?? 0,
        roomsCharged: c?.rooms ?? 0,
        afterCheckOut: seesLate
          ? {
              open: of('open'),
              collected: of('collected'),
              writtenOff: of('written_off'),
            }
          : "You don't have access to late charges.",
      }
    }),
  )
  const withAny = scope.hotels
    .filter(
      (h) =>
        charged.some((r) => r.propertyId === h.id && !dec(r.gross).isZero()) ||
        late.some((r) => r.propertyId === h.id),
    )
    .map((h) => h.id)
  return {
    output: { dates: period.label, hotels: hotels.items, moreHotels: hotels.more },
    links: hotelLink('Open Reports', '/reports', scope, {}, withAny),
    empty: withAny.length === 0,
  }
}
