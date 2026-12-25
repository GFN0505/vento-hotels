// See rooms on the booking site: every room type of the hotel with rooms left for the guest's
// dates (never counting the overbooking limit), its photo and text, and each plan on the site with
// its all-in total from the same availability read as the desk's Room & rate. A read, no locks:
// Confirm checks again under the locks.
import {
  type BookablePlan,
  calendarDateIn,
  cancellationTerms,
  clockAt,
  dec,
  formatNaira,
  type MealPlan,
  nightsBetween,
  type RestrictionBreak,
  SITE_MAX_NIGHTS,
  SITE_MAX_ROOMS,
  type SitePlan,
  type SiteRooms,
  type SiteSearch,
  siteDayWords,
  siteSearchSchema,
  toAmount,
} from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { bookingSiteRoomTypes } from '../db/schema/booking-site.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { availability } from '../reservations/availability.ts'
import { arrivalWindow, type LoadedSite, photoUrls } from './access.ts'
import type { SiteDeps } from './confirm.ts'
import { badDates } from './errors.ts'
import { type PaySetup, payLines, sellable, sitePaySetup } from './pay.ts'
import { freeAllowed, guaranteePolicy, reserveView } from './reserve.ts'

type Reader = Pick<Database, 'select'>

// The dates the site takes; otherwise which rule they break, in the guest's words.
export function requireSiteDates(
  loaded: Pick<LoadedSite, 'hotel'>,
  search: { arrival: string; departure: string },
): number {
  const window = arrivalWindow(loaded.hotel)
  if (search.arrival < window.first) {
    throw badDates(`Pick an arrival from ${siteDayWords(window.first)}.`)
  }
  if (search.arrival > window.last) {
    throw badDates('We take bookings up to a year ahead. Pick an earlier arrival.')
  }
  const nights = nightsBetween(search.arrival, search.departure)
  if (nights < 1) throw badDates('Check-out must be after check-in.')
  if (nights > SITE_MAX_NIGHTS) {
    throw badDates(`Book up to ${SITE_MAX_NIGHTS} nights online. Call us for a longer stay.`)
  }
  return nights
}

const MEALS: Record<MealPlan, string | null> = {
  room_only: null,
  bed_breakfast: 'Breakfast included',
  half_board: 'Breakfast and dinner included',
  full_board: 'All meals included',
}

// Why a plan can't be booked for these dates, as the guest reads it.
const nightsNeeded = (breaks: readonly RestrictionBreak[]) =>
  breaks[0]?.kind === 'min_stay' && breaks.length === 1 ? (breaks[0].minStay ?? 2) : null

export function blockedWords(breaks: readonly RestrictionBreak[]): string | null {
  const [first] = breaks
  if (!first) return null
  if (first.kind === 'min_stay') return `Minimum ${first.minStay ?? 2} nights`
  if (first.kind === 'closed_to_arrival') return 'No arrivals on this date'
  return `Not available on ${siteDayWords(first.date)}`
}

export const sleepsWords = (type: { maxAdults: number; maxChildren: number }) =>
  `Sleeps ${type.maxAdults}${type.maxChildren ? ` + ${type.maxChildren} ${type.maxChildren === 1 ? 'child' : 'children'}` : ''}`

type Hotel = LoadedSite['hotel']

// "Free cancellation until Tue 1 Dec, 14:00", or why there's none.
export function cancellationWords(
  policy: BookablePlan['terms']['cancellation'],
  arrival: string,
  hotel: Pick<Hotel, 'checkInTime' | 'timeZone'>,
  now = new Date(),
): { words: string; freeUntil: Date | null } {
  const terms = cancellationTerms(
    policy,
    { arrival, firstNightGross: '0', total: '0' },
    { checkInTime: hotel.checkInTime.slice(0, 5), timeZone: hotel.timeZone },
  )
  if (terms.kind === 'non_refundable') return { words: 'Non-refundable', freeUntil: null }
  if (terms.deadline.getTime() <= now.getTime()) {
    return { words: 'No free cancellation for these dates', freeUntil: null }
  }
  const day = siteDayWords(calendarDateIn(hotel.timeZone, terms.deadline))
  const time = clockAt(terms.deadline.toISOString(), hotel.timeZone)
  return { words: `Free cancellation until ${day}, ${time}`, freeUntil: terms.deadline }
}

// The plans this hotel sells on its site: active, anyone can book, switched on.
export async function sitePlanIds(db: Reader, loaded: Pick<LoadedSite, 'site'>) {
  const rows = await db
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(
      and(
        eq(ratePlans.organizationId, loaded.site.organizationId),
        eq(ratePlans.propertyId, loaded.site.propertyId),
        eq(ratePlans.onBookingSite, true),
        eq(ratePlans.bookableBy, 'anyone'),
        isNull(ratePlans.archivedAt),
      ),
    )
  return new Set(rows.map((row) => row.id))
}

const nonRefundableOf = (plan: BookablePlan) => plan.terms.cancellation.kind === 'non_refundable'

function planView(
  plan: BookablePlan,
  stay: { arrival: string; departure: string },
  nights: number,
  left: number,
  { site, hotel }: Pick<LoadedSite, 'site' | 'hotel'>,
  pay: PaySetup,
): SitePlan {
  const total = plan.totalIncl
  const nonRefundable = nonRefundableOf(plan)
  const byRooms = Array.from({ length: Math.min(SITE_MAX_ROOMS, Math.max(1, left)) }, (_, i) => {
    const amount = toAmount(dec(total).times(i + 1))
    const firstNight = toAmount(dec(plan.firstNightIncl).times(i + 1))
    return {
      rooms: i + 1,
      total: amount,
      totalText: formatNaira(amount),
      pay: payLines(pay, { total: amount, firstNight, nonRefundable }),
    }
  })
  return {
    ratePlanId: plan.ratePlanId,
    name: plan.name,
    meals: MEALS[plan.mealPlan],
    total,
    totalText: formatNaira(total),
    byRooms,
    // The site's own terms (decision 0056): reserved free costs nothing to cancel.
    cancellation:
      !nonRefundable && freeAllowed(site, pay, stay)
        ? 'Free cancellation'
        : cancellationWords(
            nonRefundable ? plan.terms.cancellation : guaranteePolicy(site, pay.setting),
            stay.arrival,
            hotel,
          ).words,
    nonRefundable,
    blocked: nights > 0 ? blockedWords(plan.breaks) : null,
    needsNights: nightsNeeded(plan.breaks),
    // Only when the nights add up to the total exactly (no lost kobo).
    nightText:
      !plan.varies && dec(plan.perNightIncl).times(nights).equals(total)
        ? formatNaira(plan.perNightIncl)
        : null,
  }
}

export async function siteRooms(
  deps: SiteDeps,
  loaded: LoadedSite,
  input: Record<string, unknown>,
): Promise<SiteRooms> {
  const parsed = siteSearchSchema.safeParse(input)
  if (!parsed.success) throw badDates(parsed.error.issues[0]?.message ?? 'Check the dates.')
  return roomsOnSite(deps.db, loaded, parsed.data, Boolean(deps.paystack))
}

// What the site shows for a search (the booking assistant's quote reads the same, brick 8).
// `paystackOn`: the server takes Paystack payments; without it the hotel's transfer setting (decision
// 0055) still applies.
export async function roomsOnSite(
  db: Database,
  loaded: LoadedSite,
  search: SiteSearch,
  paystackOn: boolean,
): Promise<SiteRooms> {
  const nights = requireSiteDates(loaded, search)
  const [found, onSite, texts, pay] = await Promise.all([
    availability(db, loaded.access, { propertyId: loaded.hotel.id, ...search }),
    sitePlanIds(db, loaded),
    db
      .select()
      .from(bookingSiteRoomTypes)
      .where(
        and(
          eq(bookingSiteRoomTypes.organizationId, loaded.site.organizationId),
          eq(bookingSiteRoomTypes.propertyId, loaded.hotel.id),
        ),
      ),
    sitePaySetup(db, loaded, paystackOn),
  ])
  const textOf = new Map(texts.map((row) => [row.roomTypeId, row]))
  const roomTypes = found.roomTypes.map((type) => {
    const left = type.lowest.left
    // A non-refundable plan is paid now, so it isn't sold when the site can't take money.
    const plans = type.plans.filter(
      (plan) => onSite.has(plan.ratePlanId) && sellable(pay, nonRefundableOf(plan)),
    )
    const unavailable =
      type.reason === 'too_many_guests' ? 'too_many_guests' : left < 1 ? 'sold_out' : null
    const text = textOf.get(type.id)
    return {
      roomTypeId: type.id,
      name: type.name,
      description: text?.description ?? '',
      photos: photoUrls(text?.photos),
      sleeps: sleepsWords(type),
      left,
      unavailable: unavailable as SiteRooms['roomTypes'][number]['unavailable'],
      soldOutOn: left < 1 ? type.lowest.date : null,
      plans: plans.map((plan) => planView(plan, search, nights, left, loaded, pay)),
    }
  })
  // Types with no plan on the site aren't shown at all.
  return {
    search,
    nights,
    reserve: reserveView(loaded, pay, search),
    roomTypes: roomTypes.filter((type) => type.plans.length > 0),
  }
}
