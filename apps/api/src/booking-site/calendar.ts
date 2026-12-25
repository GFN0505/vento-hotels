// The booking site's price calendar: for each night of a month, the lowest all-in price of a room
// still free, and each room type's lowest price that month. Priced through the same maths, taxes and
// rooms-left rule as See rooms, so a square never shows a price the next step doesn't. A read, no
// locks.
import {
  addDays,
  dec,
  formatNaira,
  nightTaxes,
  type SiteCalendar,
  shortNaira,
  siteCalendarQuerySchema,
  stayNights,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { bookingSiteRoomTypes } from '../db/schema/booking-site.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { rulesByNight } from '../finance/taxes.ts'
import { nightsByType } from '../rates/quote.ts'
import { loadBookingHotel } from '../reservations/context.ts'
import { bookedFor, capacityOf, keyOf, leftOn } from '../reservations/locks.ts'
import { arrivalWindow, type LoadedSite, photoUrls } from './access.ts'
import type { SiteDeps } from './confirm.ts'
import { badDates } from './errors.ts'
import { sellable, sitePaySetup } from './pay.ts'
import { sitePlanIds, sleepsWords } from './rooms.ts'

type Offer = { price: string; minStay: number; noArrival: boolean }

const cheapest = (prices: readonly string[]) =>
  prices.reduce<string | null>(
    (low, price) => (low === null || dec(price).lessThan(low) ? price : low),
    null,
  )

// What a night says: the shortest stay that can start then, at its lowest price. A cheaper rate that
// needs more nights never sets the price of a night it can't be booked for. When no stay can start,
// the night is part of a longer one, at its lowest price.
function nightOffer(offers: readonly Offer[]): Offer | null {
  const starts = offers.filter((offer) => !offer.noArrival)
  const least = Math.min(...starts.map((offer) => offer.minStay))
  const list = starts.length > 0 ? starts.filter((offer) => offer.minStay === least) : offers
  const price = cheapest(list.map((offer) => offer.price))
  return list.find((offer) => offer.price === price) ?? null
}

// The nights of the month a guest can still book: from the first arrival to a year ahead.
function monthNights(month: string, window: { first: string; last: string }): string[] {
  const nights: string[] = []
  for (let date = `${month}-01`; date.startsWith(month); date = addDays(date, 1)) {
    if (date >= window.first && date <= window.last) nights.push(date)
  }
  return nights
}

export async function siteCalendar(
  deps: SiteDeps,
  loaded: LoadedSite,
  input: Record<string, unknown>,
): Promise<SiteCalendar> {
  const parsed = siteCalendarQuerySchema.safeParse(input)
  if (!parsed.success) throw badDates(parsed.error.issues[0]?.message ?? 'Check the month.')
  const { adults, children } = parsed.data
  const window = arrivalWindow(loaded.hotel)
  const month = parsed.data.month ?? window.first.slice(0, 7)
  const nights = monthNights(month, window)
  const [arrival] = nights
  if (!arrival) throw badDates('We take bookings up to a year ahead. Pick another month.')
  const { db } = deps
  const scope = { organizationId: loaded.site.organizationId, propertyId: loaded.hotel.id }
  const stay = { arrival, departure: addDays(arrival, nights.length) }
  const [all, onSite, pay, hotel, texts] = await Promise.all([
    nightsByType(db, loaded.access, { propertyId: scope.propertyId, ...stay, adults, children }),
    sitePlanIds(db, loaded),
    sitePaySetup(db, loaded, Boolean(deps.paystack)),
    loadBookingHotel(db, loaded.access, scope.propertyId),
    db
      .select()
      .from(bookingSiteRoomTypes)
      .where(
        and(
          eq(bookingSiteRoomTypes.organizationId, scope.organizationId),
          eq(bookingSiteRoomTypes.propertyId, scope.propertyId),
        ),
      ),
  ])
  const refundable = await refundableOf(deps, scope.organizationId, [...onSite])
  const ids = all.map((entry) => entry.type.id)
  const [capacity, rules, booked] = await Promise.all([
    capacityOf(db, scope, ids),
    rulesByNight(db, loaded.access, hotel, stayNights(stay.arrival, nights.length)),
    bookedFor(db, scope, ids, stay.arrival, addDays(stay.departure, -1)),
  ])
  const textOf = new Map(texts.map((row) => [row.roomTypeId, row]))
  const offers = new Map<string, Offer[]>(nights.map((date) => [date, []]))
  const roomTypes: SiteCalendar['roomTypes'] = []
  let roomForParty = false
  for (const { type, fits, plans } of all) {
    const sold = plans.filter(
      ({ plan }) => onSite.has(plan.id) && sellable(pay, !refundable.has(plan.id)),
    )
    if (sold.length === 0 || (capacity.get(type.id)?.rooms ?? 0) < 1) continue
    const free = sold.flatMap(({ plan, nights: lines }) =>
      lines.flatMap(({ date, line, night }) => {
        const taken = booked.get(keyOf({ roomTypeId: type.id, date })) ?? 0
        if (night.closed || leftOn(capacity.get(type.id), taken, date).left < 1) return []
        const price = nightTaxes(
          {
            soldPrice: line.price,
            extraAdult: line.extraAdult,
            mealAllocation: line.mealAllocation,
          },
          rules.get(date) ?? [],
          plan.pricesIncludeTaxes,
        ).gross
        return [{ date, price, minStay: night.minStay, noArrival: night.closedToArrival }]
      }),
    )
    if (fits) roomForParty = true
    if (fits) for (const offer of free) offers.get(offer.date)?.push(offer)
    const low = cheapest(free.map((offer) => offer.price))
    roomTypes.push({
      roomTypeId: type.id,
      name: type.name,
      description: textOf.get(type.id)?.description ?? '',
      photos: photoUrls(textOf.get(type.id)?.photos),
      sleeps: sleepsWords(type),
      fromText: low && formatNaira(low),
    })
  }
  const shown = new Map([...offers].map(([date, list]) => [date, nightOffer(list)]))
  const prices = [...shown.values()].flatMap((offer) => (offer ? [offer.price] : []))
  const low = cheapest(prices)
  // When every night costs the same, no night is the best value.
  const varies = prices.some((price) => low !== null && !dec(price).equals(low))
  return {
    month,
    fromText: low && formatNaira(low),
    roomForParty,
    payOnArrival: !pay.rail || loaded.site.freeReserve,
    days: nights.map((date) => {
      const offer = shown.get(date) ?? null
      const price = offer?.price ?? null
      return {
        date,
        open: price !== null,
        noArrival: offer?.noArrival ?? false,
        priceText: price && formatNaira(price),
        shortText: price && shortNaira(price),
        lowest: varies && price !== null && low !== null && dec(price).equals(low),
        minStay: offer && !offer.noArrival ? offer.minStay : 1,
      }
    }),
    roomTypes,
  }
}

// The plans that can be cancelled (a non-refundable one is only sold when the site takes money).
async function refundableOf(
  deps: SiteDeps,
  organizationId: string,
  planIds: string[],
): Promise<ReadonlySet<string>> {
  if (planIds.length === 0) return new Set()
  const rows = await deps.db
    .select({ id: ratePlans.id, kind: ratePlans.cancellationKind })
    .from(ratePlans)
    .where(and(eq(ratePlans.organizationId, organizationId), inArray(ratePlans.id, planIds)))
  return new Set(rows.filter((row) => row.kind !== 'non_refundable').map((row) => row.id))
}
