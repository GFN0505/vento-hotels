// Fix brief steps-to-cut 5 (the owner's rule): what Charge late check-out starts from. The hotel's
// rule in force on its business date takes a share of the stay's last night's room rate (all-in,
// meals left out): one share for leaving by `halfUntil` on the hotel's own clock, another after it,
// or once the day of departure has passed. Nothing is posted here; the desk can change the amount.
import { calendarDateIn, dec, type LateCheckOutPrice, percentOf, toAmount } from '@vento/shared'
import { and, desc, eq, lt, lte } from 'drizzle-orm'
import { lateCheckOutRules } from '../db/schema/front-desk.ts'
import { stayNights, stays } from '../db/schema/reservations.ts'
import { clockIn } from '../finance/context.ts'
import { type Reader, requireMoney } from '../folios/context.ts'
import { POST_ONLY } from '../folios/errors.ts'
import { priceNights } from '../folios/room-nights.ts'
import { stayHotel } from '../reservations/assign/assign.ts'
import type { StoredTerms } from '../reservations/change/load.ts'
import { readBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

type Rule = { halfUntil: string; beforePercent: string; afterPercent: string }

export async function lateCheckOutRuleOf(
  db: Reader,
  access: Pick<Access, 'organizationId'>,
  propertyId: string,
  on: string,
): Promise<Rule | null> {
  const [rule] = await db
    .select({
      halfUntil: lateCheckOutRules.halfUntil,
      beforePercent: lateCheckOutRules.beforePercent,
      afterPercent: lateCheckOutRules.afterPercent,
    })
    .from(lateCheckOutRules)
    .where(
      and(
        eq(lateCheckOutRules.organizationId, access.organizationId),
        eq(lateCheckOutRules.propertyId, propertyId),
        lte(lateCheckOutRules.effectiveFrom, on),
      ),
    )
    .orderBy(desc(lateCheckOutRules.effectiveFrom))
    .limit(1)
  return rule ? { ...rule, halfUntil: rule.halfUntil.slice(0, 5) } : null
}

// Past `halfUntil` on the day of departure, or any time after that day (the guest stayed on past
// midnight before night audit closed it).
export function afterHalfUntil(
  departure: string,
  hotel: { timeZone: string },
  halfUntil: string,
  now: Date,
): boolean {
  const today = calendarDateIn(hotel.timeZone, now)
  if (today !== departure) return today > departure
  return clockIn(hotel.timeZone, now) > halfUntil
}

export async function lateCheckOutPrice(
  db: Reader,
  access: Access,
  input: { stayId: string },
  now: Date = new Date(),
): Promise<LateCheckOutPrice> {
  requireMoney(access, 'folio.post', POST_ONLY)
  const where = await stayHotel(db, access, input.stayId)
  const hotel = await readBookingHotel(db, access, where.propertyId)
  const [stay] = await db
    .select({ departure: stays.departure, terms: stays.terms })
    .from(stays)
    .where(and(eq(stays.id, input.stayId), eq(stays.organizationId, access.organizationId)))
  const rule = await lateCheckOutRuleOf(db, access, hotel.id, hotel.businessDate)
  const none = { price: null, percent: '0', after: false, halfUntil: null, nightRate: null }
  if (!stay || !rule) return none
  const after = afterHalfUntil(stay.departure, hotel, rule.halfUntil, now)
  const percent = after ? rule.afterPercent : rule.beforePercent
  const [last] = await db
    .select()
    .from(stayNights)
    .where(and(eq(stayNights.stayId, input.stayId), lt(stayNights.date, stay.departure)))
    .orderBy(desc(stayNights.date))
    .limit(1)
  const [priced] = last
    ? await priceNights(db, access, hotel, stay.terms as StoredTerms, [last])
    : []
  if (!priced) return none
  const nightRate = priced.taxes.room.gross
  return {
    price: toAmount(percentOf(nightRate, percent)),
    percent: dec(percent).toString(),
    after,
    halfUntil: rule.halfUntil,
    nightRate,
  }
}

// A late check-out charged below the rule's price (all of it, qty × price): how far below, for the
// discount on the owner's report; null when the rule gives no price or the charge meets it.
export async function belowLateCheckOutRule(
  db: Reader,
  access: Access,
  stayId: string,
  gross: string,
  now: Date = new Date(),
): Promise<{ rulePrice: string; percentOff: string } | null> {
  const rule = await lateCheckOutPrice(db, access, { stayId }, now)
  if (!rule.price || !dec(gross).lessThan(rule.price)) return null
  const off = dec(rule.price).minus(gross).dividedBy(rule.price).times(100)
  return { rulePrice: rule.price, percentOff: off.toDecimalPlaces(2).toString() }
}
