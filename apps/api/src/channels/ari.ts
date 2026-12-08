// What a push sends (spec: "Main path"), read after the changes committed, from the same rows the
// desk and the booking site read:
// - availability = the tape chart's Available figure per room type and night (rooms less out of
//   order less booked, from room_type_inventory), never adding the overbooking limit, floored at 0;
// - rate = the all-in price of one night at the plan's base occupancy, as the booking site quotes it
//   (the plan's own or derived price, its meal allocation, the hotel's tax rules for that night);
// - restrictions = closed → stop sell, closed to arrival, minimum stay on arrival. Nothing else.
// Only mapped rows (on, with the provider's ids) of active room types and plans are read. A row
// turned off, or whose room type or plan was archived, is sent once more as closed (0 rooms, stop
// sell, over the whole window) unless another live row still uses its provider ids.
import { addDays, nightOf, nightTaxes } from '@vento/shared'
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { channelMappings, type PushRange } from '../db/schema/channels.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { groupHotels } from '../finance/context.ts'
import { rulesByNight } from '../finance/taxes.ts'
import type { AvailabilityValue, RateValue } from '../integrations/channels/provider.ts'
import { loadPricing, sourceFor } from '../rates/pricing-data.ts'
import { bookedFor, capacityOf, keyOf, leftOn } from '../reservations/locks.ts'

type Reader = Pick<Database, 'select'>
type Scope = { organizationId: string; propertyId: string }

export type MappedPair = {
  roomTypeId: string
  ratePlanId: string
  providerRoomTypeId: string
  providerRatePlanId: string
}

// The rows a push may send: on, with the provider's ids, for an active room type and plan. One per
// provider rate plan (Save mapping refuses two Vento pairs on one).
export async function mappedPairs(db: Reader, scope: Scope): Promise<MappedPair[]> {
  const rows = await db
    .select({
      roomTypeId: channelMappings.roomTypeId,
      ratePlanId: channelMappings.ratePlanId,
      providerRoomTypeId: channelMappings.providerRoomTypeId,
      providerRatePlanId: channelMappings.providerRatePlanId,
    })
    .from(channelMappings)
    .innerJoin(
      roomTypes,
      and(eq(roomTypes.id, channelMappings.roomTypeId), isNull(roomTypes.archivedAt)),
    )
    .innerJoin(
      ratePlans,
      and(eq(ratePlans.id, channelMappings.ratePlanId), isNull(ratePlans.archivedAt)),
    )
    .where(
      and(
        eq(channelMappings.organizationId, scope.organizationId),
        eq(channelMappings.propertyId, scope.propertyId),
        eq(channelMappings.on, true),
        isNotNull(channelMappings.providerRoomTypeId),
        isNotNull(channelMappings.providerRatePlanId),
      ),
    )
  const byRate = new Map<string, MappedPair>()
  for (const row of rows) {
    if (!row.providerRoomTypeId || !row.providerRatePlanId) continue
    if (byRate.has(row.providerRatePlanId)) continue
    byRate.set(row.providerRatePlanId, {
      roomTypeId: row.roomTypeId,
      ratePlanId: row.ratePlanId,
      providerRoomTypeId: row.providerRoomTypeId,
      providerRatePlanId: row.providerRatePlanId,
    })
  }
  return [...byRate.values()]
}

export type ClosingPair = {
  mappingIds: string[]
  providerRoomTypeId: string | null
  providerRatePlanId: string | null
}

// Rows waiting to be closed at the provider: their provider room type gets 0 rooms (unless a live
// pair still sells it) and their provider rate plan stop sell (unless a live pair still uses it).
export async function closingPairs(
  db: Reader,
  scope: Scope,
  live: readonly MappedPair[],
): Promise<ClosingPair[]> {
  const rows = await db
    .select({
      id: channelMappings.id,
      providerRoomTypeId: channelMappings.providerRoomTypeId,
      providerRatePlanId: channelMappings.providerRatePlanId,
    })
    .from(channelMappings)
    .where(
      and(
        eq(channelMappings.organizationId, scope.organizationId),
        eq(channelMappings.propertyId, scope.propertyId),
        eq(channelMappings.closePending, true),
      ),
    )
  const liveRooms = new Set(live.map((p) => p.providerRoomTypeId))
  const liveRates = new Set(live.map((p) => p.providerRatePlanId))
  return rows.map((row) => ({
    mappingIds: [row.id],
    providerRoomTypeId:
      row.providerRoomTypeId && !liveRooms.has(row.providerRoomTypeId)
        ? row.providerRoomTypeId
        : null,
    providerRatePlanId:
      row.providerRatePlanId && !liveRates.has(row.providerRatePlanId)
        ? row.providerRatePlanId
        : null,
  }))
}

const nightsOf = (from: string, to: string): string[] => {
  const out: string[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) out.push(date)
  return out
}

// ISO dates compare as text (Math.min/max would turn them into NaN).
export const earlier = (a: string, b: string) => (a.localeCompare(b) <= 0 ? a : b)
export const later = (a: string, b: string) => (a.localeCompare(b) >= 0 ? a : b)

// Ranges clipped to the window (business date onwards, CHANNEL_WINDOW_DAYS long); empty ones dropped.
export function clip(
  ranges: readonly PushRange[],
  window: { from: string; to: string },
): PushRange[] {
  return ranges.flatMap((range) => {
    const from = later(range.from, window.from)
    const to = earlier(range.to, window.to)
    return from <= to ? [{ ...range, from, to }] : []
  })
}

export async function readAri(
  db: Reader,
  scope: Scope,
  ranges: readonly PushRange[],
  window: { from: string; to: string },
): Promise<{ availability: AvailabilityValue[]; rates: RateValue[]; closedMappingIds: string[] }> {
  const wanted = clip(ranges, window)
  const pairs = await mappedPairs(db, scope)
  const closing = await closingPairs(db, scope, pairs)
  const closed = closedValues(closing, window)
  if (wanted.length === 0 || pairs.length === 0) return { ...closed }
  const from = wanted.reduce((low, r) => earlier(r.from, low), window.to)
  const to = wanted.reduce((high, r) => later(r.to, high), window.from)

  // Availability: (provider room type, night) for each range's room types.
  const providerRoom = new Map(pairs.map((p) => [p.roomTypeId, p.providerRoomTypeId]))
  const roomNights = new Map<string, { roomTypeId: string; date: string }>()
  for (const range of wanted.filter((r) => r.kind === 'availability')) {
    const types = range.roomTypeId ? [range.roomTypeId] : [...providerRoom.keys()]
    for (const roomTypeId of types.filter((id) => providerRoom.has(id))) {
      for (const date of nightsOf(range.from, range.to)) {
        roomNights.set(keyOf({ roomTypeId, date }), { roomTypeId, date })
      }
    }
  }

  // Rates and restrictions: (pair, night) for each range's room types and plans (a plan's derived
  // followers move with it).
  const pricing = await loadPricing(db, scope, { from, to })
  const rateNights = new Map<string, { pair: MappedPair; date: string }>()
  for (const range of wanted.filter((r) => r.kind !== 'availability')) {
    for (const pair of pairs) {
      if (range.roomTypeId && pair.roomTypeId !== range.roomTypeId) continue
      const plan = pricing.byId.get(pair.ratePlanId)
      if (range.ratePlanId && plan?.id !== range.ratePlanId && plan?.parentId !== range.ratePlanId)
        continue
      for (const date of nightsOf(range.from, range.to)) {
        rateNights.set(`${pair.providerRatePlanId}:${date}`, { pair, date })
      }
    }
  }

  const availability: AvailabilityValue[] = []
  if (roomNights.size > 0) {
    const typeIds = [...new Set([...roomNights.values()].map((n) => n.roomTypeId))]
    // One after the other on one snapshot (the caller's repeatable-read transaction).
    const capacity = await capacityOf(db, scope, typeIds)
    const booked = await bookedFor(db, scope, typeIds, from, to)
    for (const night of roomNights.values()) {
      const cap = capacity.get(night.roomTypeId)
      if (!cap) continue
      const sold = booked.get(keyOf(night)) ?? 0
      availability.push({
        providerRoomTypeId: providerRoom.get(night.roomTypeId) ?? '',
        date: night.date,
        // The Available figure: never the overbooking limit on top.
        availability: leftOn(cap, sold, night.date).left,
      })
    }
  }

  const rates: RateValue[] = []
  if (rateNights.size > 0) {
    const hotel = (await groupHotels(db, scope.organizationId)).find(
      (h) => h.id === scope.propertyId,
    )
    if (!hotel) return { ...closed, availability: [...closed.availability, ...availability] }
    const dates = [...new Set([...rateNights.values()].map((n) => n.date))]
    const rules = await rulesByNight(db as Database, scope, hotel, dates)
    for (const { pair, date } of rateNights.values()) {
      const plan = pricing.byId.get(pair.ratePlanId)
      if (!plan) continue
      const source = sourceFor(plan, pair.roomTypeId, pricing)
      if (!source) continue
      const night = nightOf(source, plan.adjustment, plan.minStay, date)
      const taxes = nightTaxes(
        {
          soldPrice: night.price,
          extraAdult: '0.00',
          mealAllocation: plan.mealAllocation ?? '0.00',
        },
        rules.get(date) ?? [],
        plan.pricesIncludeTaxes,
      )
      rates.push({
        providerRatePlanId: pair.providerRatePlanId,
        date,
        rate: taxes.gross,
        stopSell: night.closed,
        closedToArrival: night.closedToArrival,
        minStayArrival: night.minStay,
      })
    }
  }
  return {
    availability: [...closed.availability, ...availability],
    rates: [...closed.rates, ...rates],
    closedMappingIds: closed.closedMappingIds,
  }
}

// Closed values for the window: 0 rooms and stop sell (no price) on every night.
function closedValues(closing: readonly ClosingPair[], window: { from: string; to: string }) {
  const availability: AvailabilityValue[] = []
  const rates: RateValue[] = []
  const rooms = new Set<string>()
  const plans = new Set<string>()
  for (const pair of closing) {
    if (pair.providerRoomTypeId) rooms.add(pair.providerRoomTypeId)
    if (pair.providerRatePlanId) plans.add(pair.providerRatePlanId)
  }
  for (const date of nightsOf(window.from, window.to)) {
    for (const providerRoomTypeId of rooms) {
      availability.push({ providerRoomTypeId, date, availability: 0 })
    }
    for (const providerRatePlanId of plans) {
      rates.push({
        providerRatePlanId,
        date,
        rate: null,
        stopSell: true,
        closedToArrival: false,
        minStayArrival: 1,
      })
    }
  }
  return { availability, rates, closedMappingIds: closing.flatMap((pair) => pair.mappingIds) }
}
