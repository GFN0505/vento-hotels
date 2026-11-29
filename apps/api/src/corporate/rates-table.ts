// The account page's Negotiated rates (spec: "Negotiated rates"): one row per linked plan × room
// type at the hotels in view, with the plan's standard weekday price on its basis, the hotel's best
// available (its base plan's standard weekday price for that type) and the meal plan. Four queries
// whatever the number of links, plus one base-plan read per hotel.
import { derivePrice, type NegotiatedRate, toAmount } from '@vento/shared'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { corporateAccountPlans } from '../db/schema/corporate.ts'
import { ratePlanRoomTypes, ratePlans } from '../db/schema/rates.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import type { Reader } from '../folios/context.ts'
import { baseRates } from '../rates/base-rate.ts'
import { adjustmentOf } from '../rates/plan-model.ts'
import { type Access, can } from '../tenancy/access.ts'
import { seesHotel, type View } from './scope.ts'

export async function negotiatedRates(
  db: Reader,
  access: Access,
  account: { id: string; archivedAt: Date | null },
  view: View,
): Promise<NegotiatedRate[]> {
  if (view.hotelIds.size === 0) return []
  const links = await db
    .select({
      linkId: corporateAccountPlans.id,
      propertyId: corporateAccountPlans.propertyId,
      plan: ratePlans,
    })
    .from(corporateAccountPlans)
    .innerJoin(ratePlans, eq(ratePlans.id, corporateAccountPlans.ratePlanId))
    .where(
      and(
        eq(corporateAccountPlans.organizationId, access.organizationId),
        eq(corporateAccountPlans.accountId, account.id),
        inArray(corporateAccountPlans.propertyId, [...view.hotelIds]),
      ),
    )
    .orderBy(asc(ratePlans.sortOrder), asc(ratePlans.name))
  if (links.length === 0) return []
  // A derived plan's price comes from its parent's standard price.
  const planIds = [
    ...new Set(links.flatMap((l) => [l.plan.id, ...(l.plan.parentId ? [l.plan.parentId] : [])])),
  ]
  const prices = await db
    .select({
      ratePlanId: ratePlanRoomTypes.ratePlanId,
      roomTypeId: ratePlanRoomTypes.roomTypeId,
      weekday: ratePlanRoomTypes.weekdayPrice,
      roomTypeName: roomTypes.name,
      sortOrder: roomTypes.sortOrder,
    })
    .from(ratePlanRoomTypes)
    .innerJoin(roomTypes, eq(roomTypes.id, ratePlanRoomTypes.roomTypeId))
    .where(and(inArray(ratePlanRoomTypes.ratePlanId, planIds), isNull(roomTypes.archivedAt)))
    .orderBy(asc(roomTypes.sortOrder), asc(roomTypes.name))
  const priceOf = (planId: string, typeId: string) =>
    prices.find((p) => p.ratePlanId === planId && p.roomTypeId === typeId)?.weekday ?? null
  const hotelIds = [...new Set(links.map((l) => l.propertyId))]
  const best = new Map(
    await Promise.all(
      hotelIds.map(async (id) => [id, await baseRates(db, access.organizationId, id)] as const),
    ),
  )
  const hotelName = new Map(view.group.map((h) => [h.id, h.name]))
  const manage = can(access, 'corporate.manage') && account.archivedAt === null
  const out: NegotiatedRate[] = []
  for (const link of links) {
    const { plan } = link
    const adjustment = adjustmentOf(plan)
    for (const type of prices.filter((p) => p.ratePlanId === plan.id)) {
      const own = plan.pricing === 'own' ? type.weekday : null
      const parent = plan.parentId ? priceOf(plan.parentId, type.roomTypeId) : null
      const price =
        own ?? (parent && adjustment ? derivePrice(parent, adjustment) : (parent ?? null))
      if (price === null) continue
      out.push({
        linkId: link.linkId,
        propertyId: link.propertyId,
        hotelName: hotelName.get(link.propertyId) ?? '',
        ratePlanId: plan.id,
        planName: plan.name,
        planArchived: plan.archivedAt !== null,
        roomTypeId: type.roomTypeId,
        roomTypeName: type.roomTypeName,
        price: toAmount(price),
        pricesIncludeTaxes: plan.pricesIncludeTaxes,
        bestAvailable: best.get(link.propertyId)?.forType(type.roomTypeId)?.amount ?? null,
        mealPlan: plan.mealPlan,
        canRemove: manage && seesHotel(access, link.propertyId),
      })
    }
  }
  return out
}
