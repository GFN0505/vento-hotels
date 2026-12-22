// Analytics (spec: docs/specs/stage-6-analytics.md, "Demo seed"): the Kora group looks like a real
// group on day one.
// - History: stays checked out at every hotel from go-live to this morning, so occupancy sits between
//   55% and 85% with weekend (Friday and Saturday night) peaks, Victoria Island's rate the highest and
//   Port Harcourt's the lowest (more Standard Queens and Non-refundable), food and drinks on most
//   days, laundry at Abuja and Port Harcourt (Kora Hospitality Ltd leaves Laundry unmapped, so its
//   hotels post none: Suspense keeps its one item), and a channel mix of Booking.com, Expedia, the
//   booking site, walk-ins, corporate, WhatsApp and phone. Each night is posted on its own business
//   date as the audit would, priced from the plan's own prices with the tax rules in force; the guest
//   pays cash on their last night on that day's history shift (closed balanced), so the closes the
//   rest of the seed makes (every date since go-live, seedLastNight) read them as they happened.
//   Rooms are free of the demo's own stays; stays leaving today checked out this morning.
// - On the books (`seedForwardBookings`, at the end of the seed so no other demo booking moves):
//   confirmed reservations for the next 90 nights at Ikeja GRA, Abuja and Port Harcourt, more in the
//   next two weeks, Christmas and New Year strong, a corporate group in January; Victoria Island from
//   night 31 on, past the dates its own demo bookings and walkthroughs use.
// Rows are written directly in bulk (thousands of nights), with no audit events: they stand for what
// happened before the demo begins, like the opening balances. Reservation numbers start at 5001 in
// each month (7001 for the bookings to come) so the demo's own numbers (VI-…-0482) stay as the walkthroughs print them.
import {
  addDays,
  type CountLine,
  cancellationTerms,
  dec,
  EMPTY_COUNT,
  instantAt,
  type NightTaxes,
  newId,
  nightOf,
  nightTaxes,
  periodOf,
  reservationNumber,
  type TaxBreakdown,
  type TaxRuleInForce,
  taxLines,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { linesFor } from '../cash/shifts/lines.ts'
import type { Database } from '../db/client.ts'
import { cashDrawers, cashierShiftCountLines, cashierShifts } from '../db/schema/cash.ts'
import {
  folioPostings,
  folios,
  payments,
  postingTaxLines,
  roomNightCharges,
} from '../db/schema/folios.ts'
import { ratePlans } from '../db/schema/rates.ts'
import {
  guests,
  reservations,
  roomTypeInventory,
  stayNights,
  stays,
} from '../db/schema/reservations.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { loadHotel } from '../finance/context.ts'
import { rulesByNight } from '../finance/taxes.ts'
import { termsOf } from '../rates/plan-model.ts'
import { loadPricing, type Pricing, sourceFor } from '../rates/pricing-data.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type HotelKey = 'vi' | 'ikeja' | 'abuja' | 'ph'

export type AnalyticsSeedContext = {
  organizationId: string
  businessDate: string
  liveSince: string
  seedStartedAt: Date
  // Group access (the owner): reads every hotel.
  owner: Access
  // Each hotel and who works its desk: checks guests in and out and keeps the history shifts.
  // `cashier` keeps the shifts where the desk's own people have shifts that day (Victoria Island).
  hotels: { key: HotelKey; id: string; desk: Access; cashier?: Access; drawer: string }[]
}

type Profile = {
  // Occupancy on a weekday night, and what Friday and Saturday add.
  base: number
  weekend: number
  types: Record<string, number>
  plans: Record<string, number>
  // Food and drinks charged to the room: how often (a stay has one bill) and the range per night.
  food: [number, number, number]
  laundry: [number, number, number] | null
}

const PROFILES: Record<HotelKey, Profile> = {
  vi: {
    base: 0.72,
    weekend: 0.1,
    types: { STQ: 0.22, DLK: 0.42, EXK: 0.28, JRS: 0.08 },
    plans: { BAR: 0.6, BB: 0.3, NRF: 0.1 },
    food: [0.55, 12_000, 60_000],
    laundry: null,
  },
  ikeja: {
    base: 0.64,
    weekend: 0.1,
    types: { STQ: 0.2, DLK: 0.38, EXK: 0.38, JRS: 0.04 },
    plans: { BAR: 0.6, BB: 0.3, NRF: 0.1 },
    food: [0.45, 8_000, 40_000],
    laundry: null,
  },
  abuja: {
    base: 0.62,
    weekend: 0.12,
    types: { STQ: 0.32, DLK: 0.42, EXK: 0.22, JRS: 0.04 },
    plans: { BAR: 0.55, BB: 0.3, NRF: 0.15 },
    food: [0.45, 8_000, 45_000],
    laundry: [0.2, 4_000, 15_000],
  },
  ph: {
    base: 0.6,
    weekend: 0.12,
    types: { STQ: 0.6, DLK: 0.32, EXK: 0.07, JRS: 0.01 },
    plans: { BAR: 0.4, BB: 0.15, NRF: 0.45 },
    food: [0.4, 6_000, 30_000],
    laundry: [0.2, 3_000, 12_000],
  },
}

type Channel = {
  source: 'ota' | 'booking_engine' | 'walk_in' | 'corporate' | 'whatsapp' | 'phone'
  name: string | null
}
const CHANNELS: [Channel, number][] = [
  [{ source: 'ota', name: 'Booking.com' }, 0.22],
  [{ source: 'ota', name: 'Expedia' }, 0.08],
  [{ source: 'booking_engine', name: null }, 0.14],
  [{ source: 'walk_in', name: null }, 0.12],
  [{ source: 'corporate', name: null }, 0.14],
  [{ source: 'whatsapp', name: null }, 0.12],
  [{ source: 'phone', name: null }, 0.18],
]
// Fewer, longer stays keep the demo cheap to seed (every test seeds it) at the same occupancy.
const LENGTHS: [number, number][] = [
  [2, 0.3],
  [3, 0.3],
  [4, 0.2],
  [5, 0.12],
  [7, 0.08],
]

const FIRST = [
  'Adaku',
  'Bolaji',
  'Chidinma',
  'Dapo',
  'Ebuka',
  'Fatima',
  'Gozie',
  'Habiba',
  'Ikechukwu',
  'Jumoke',
  'Kachi',
  'Ladi',
  'Mobolaji',
  'Nonso',
  'Oluchi',
  'Pelumi',
  'Remi',
  'Somto',
  'Titilayo',
  'Uzoma',
  'Wale',
  'Yinka',
  'Zara',
  'Amaka',
  'Dayo',
  'Ejiro',
  'Ireti',
  'Obiora',
  'Sadiq',
  'Toyin',
]
const LAST = [
  'Achebe',
  'Agbaje',
  'Akpan',
  'Amadi',
  'Anozie',
  'Awoniyi',
  'Bassey',
  'Dike',
  'Effiong',
  'Egbuna',
  'Emenike',
  'Erinle',
  'Ezeh',
  'Fagbemi',
  'Igwe',
  'Ikpeme',
  'Iroha',
  'Jegede',
  'Kalejaiye',
  'Madu',
  'Mbah',
  'Nnaji',
  'Nwafor',
  'Odili',
  'Ogbu',
  'Okpara',
  'Olatunji',
  'Onuoha',
  'Onyeka',
  'Opara',
  'Orji',
  'Osagie',
  'Oyebanji',
  'Uba',
  'Ugwu',
  'Umeh',
  'Uzor',
  'Yerima',
]

// A fixed sequence, so every seed gives the same demo (mulberry32).
function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function pick<T>(next: () => number, weighted: readonly (readonly [T, number])[]): T {
  const total = weighted.reduce((sum, [, w]) => sum + w, 0)
  let r = next() * total
  for (const [value, w] of weighted) {
    r -= w
    if (r <= 0) return value
  }
  return (weighted.at(-1) as readonly [T, number])[0]
}
const between = (next: () => number, low: number, high: number, step = 500) =>
  toAmount(String(Math.round((low + next() * (high - low)) / step) * step))
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
// Friday and Saturday nights.
const weekendNight = (date: string) => weekdayOf(date) === 5 || weekdayOf(date) === 6
const datesFrom = (from: string, to: string) => {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}
async function insertAll<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += 1000) await write(rows.slice(i, i + 1000))
}

// One hotel's rooms, plans, prices and taxes, read once.
async function hotelData(tx: Tx, context: AnalyticsSeedContext, hotelId: string, to: string) {
  const access = context.owner
  const hotel = await loadHotel(tx, access, hotelId)
  const [property] = await tx
    .select({ prefix: properties.bookingPrefix, checkInTime: properties.checkInTime })
    .from(properties)
    .where(eq(properties.id, hotelId))
  const types = await tx
    .select({ id: roomTypes.id, code: roomTypes.code, base: roomTypes.baseOccupancy })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, hotelId), isNull(roomTypes.archivedAt)))
  const roomList = await tx
    .select({ id: rooms.id, typeId: rooms.roomTypeId, number: rooms.number })
    .from(rooms)
    .where(and(eq(rooms.propertyId, hotelId), isNull(rooms.archivedAt)))
  const plans = await tx
    .select()
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, hotelId), isNull(ratePlans.archivedAt)))
  const scope = { organizationId: context.organizationId, propertyId: hotelId }
  const pricing = await loadPricing(tx, scope, { from: context.liveSince, to })
  const rules = await rulesByNight(tx, access, hotel, datesFrom(context.liveSince, to))
  return {
    hotel,
    prefix: property?.prefix ?? 'KH',
    clock: { checkInTime: property?.checkInTime ?? '14:00', timeZone: hotel.timeZone },
    types,
    rooms: roomList,
    plans,
    pricing,
    rules,
  }
}
type HotelData = Awaited<ReturnType<typeof hotelData>>

// A stay priced as the booking service prices it: the plan's own price each night, the meals the
// plan includes, taxes from the rules in force that night.
function priceStay(
  data: HotelData,
  planCode: string,
  typeId: string,
  arrival: string,
  nights: number,
) {
  const byCode = (code: string) => data.plans.find((p) => p.code === code)
  const row = byCode(planCode) ?? byCode('BAR')
  const plan = row ? data.pricing.byId.get(row.id) : undefined
  const source = plan ? sourceFor(plan, typeId, data.pricing as Pricing) : null
  if (!row || !plan || !source) return null
  const terms = termsOf(row)
  const priced = Array.from({ length: nights }, (_, i) => {
    const date = addDays(arrival, i)
    const night = nightOf(source, plan.adjustment, plan.minStay, date)
    const values = {
      date,
      planPrice: night.price,
      soldPrice: night.price,
      extraAdult: '0.00',
      mealAllocation: toAmount(terms.mealAllocation ?? '0'),
      priceFrom: night.from === 'date' ? ('date_price' as const) : ('standard_price' as const),
    }
    const taxes = nightTaxes(values, data.rules.get(date) ?? [], terms.pricesIncludeTaxes)
    return { values, taxes }
  })
  const total = toAmount(priced.reduce((sum, n) => sum.plus(n.taxes.gross), dec('0')))
  const cancellation = cancellationTerms(
    terms.cancellation,
    { arrival, firstNightGross: priced[0]?.taxes.gross ?? '0', total },
    data.clock,
  )
  return {
    row,
    priced,
    total,
    cancellation,
    terms: {
      planName: terms.name,
      planCode: terms.code,
      mealPlan: terms.mealPlan,
      mealAllocation: terms.mealAllocation,
      cancellation: terms.cancellation,
      deposit: terms.deposit,
      pricesIncludeTaxes: terms.pricesIncludeTaxes,
      penaltyAmount: cancellation.penalty,
    },
  }
}

// Guests for the seed's stays: a fixed pool of names the demo's own guests don't use (one each),
// returning across stays as regulars do. Made once, with the history.
const POOL_PHONE = '+2348130'
async function guestPool(tx: Tx, organizationId: string): Promise<string[]> {
  const found = await tx
    .select({ id: guests.id })
    .from(guests)
    .where(
      and(eq(guests.organizationId, organizationId), sql`${guests.phone} like ${`${POOL_PHONE}%`}`),
    )
    .orderBy(guests.phone)
  if (found.length > 0) return found.map((g) => g.id)
  const rows = FIRST.flatMap((first, i) =>
    LAST.map((last, j) => ({
      id: newId(),
      organizationId,
      firstName: first,
      lastName: last,
      phone: `${POOL_PHONE}${String(i * LAST.length + j).padStart(6, '0')}`,
    })),
  )
  await insertAll(rows, (chunk) => tx.insert(guests).values(chunk))
  return rows.map((r) => r.id)
}

type Planned = {
  arrival: string
  departure: string
  typeId: string
  roomId: string | null
  channel: Channel
  planCode: string
  adults: number
}

// Each night of a stay: the rows the audit writes when it posts it.
type Posting = typeof folioPostings.$inferInsert
type TaxLine = typeof postingTaxLines.$inferInsert

function chargeRows(
  base: {
    organizationId: string
    propertyId: string
    folioId: string
    byMemberId: string
    byName: string
  },
  charge: {
    code: 'room_night' | 'meal_allocation' | 'food_drinks' | 'laundry'
    department: 'rooms' | 'food' | 'laundry'
    breakdown: TaxBreakdown
    businessDate: string
    serviceDate: string | null
    stayNightId: string | null
    source: 'room_night' | 'desk'
  },
): { posting: Posting; lines: TaxLine[] } {
  const id = newId()
  return {
    posting: {
      id,
      organizationId: base.organizationId,
      propertyId: base.propertyId,
      folioId: base.folioId,
      kind: 'charge',
      chargeCode: charge.code,
      department: charge.department,
      taxCategory: charge.breakdown.category,
      qty: 1,
      unitGross: charge.breakdown.gross,
      gross: charge.breakdown.gross,
      net: charge.breakdown.net,
      rounding: charge.breakdown.rounding,
      businessDate: charge.businessDate,
      serviceDate: charge.serviceDate,
      stayNightId: charge.stayNightId,
      source: charge.source,
      byMemberId: base.byMemberId,
      byName: base.byName,
    },
    lines: charge.breakdown.lines.map((line, position) => ({
      organizationId: base.organizationId,
      propertyId: base.propertyId,
      postingId: id,
      taxId: line.taxId,
      taxRateId: line.rateId,
      kind: line.kind,
      name: line.name,
      ratePercent: line.ratePercent,
      base: line.base,
      amount: line.amount,
      position,
    })),
  }
}

// Rooms taken on each date by the demo's own stays (any status that holds a room) and out of order.
async function busyRooms(tx: Tx, hotelId: string, from: string, to: string) {
  const taken = await tx.execute<{ room_id: string; d: string }>(sql`
    select s.room_id, n.date::text as d from stays s join stay_nights n on n.stay_id = s.id
    where s.property_id = ${hotelId}::uuid and s.room_id is not null
      and s.status in ('confirmed', 'checked_in', 'checked_out')
      and n.date between ${from}::date and ${to}::date
    union
    select o.room_id, d::date::text from room_out_of_order o
    cross join generate_series(${from}::date, ${to}::date, interval '1 day') d
    where o.property_id = ${hotelId}::uuid and o.status = 'active'
      and o.from_date <= d::date and d::date < o.back_in_service`)
  const busy = new Map<string, Set<string>>()
  for (const { room_id, d } of taken.rows) {
    const set = busy.get(d) ?? new Set<string>()
    set.add(room_id)
    busy.set(d, set)
  }
  return busy
}

// Rooms sold per type per date already (the demo's own bookings, assigned or not).
async function soldByType(tx: Tx, hotelId: string, from: string, to: string) {
  const rows = await tx
    .select({
      typeId: roomTypeInventory.roomTypeId,
      date: roomTypeInventory.date,
      booked: roomTypeInventory.booked,
    })
    .from(roomTypeInventory)
    .where(
      and(
        eq(roomTypeInventory.propertyId, hotelId),
        sql`${roomTypeInventory.date} between ${from}::date and ${to}::date`,
      ),
    )
  return new Map(rows.map((r) => [`${r.typeId} ${r.date}`, r.booked]))
}

// Writes the planned stays: reservation, stay, nights and the inventory, and for stays that
// happened their folio, postings, charges and the cash paid on the last night.
async function writeStays(
  tx: Tx,
  context: AnalyticsSeedContext,
  hotel: AnalyticsSeedContext['hotels'][number],
  data: HotelData,
  planned: Planned[],
  options: { past: boolean; guestOffset: number; seed: number },
) {
  const { organizationId } = context
  const D = context.businessDate
  const propertyId = hotel.id
  const next = random(options.seed)
  const profile = PROFILES[hotel.key]
  const pool = await guestPool(tx, organizationId)
  const sequence = new Map<string, number>()
  const desk = hotel.desk
  const reservationRows: (typeof reservations.$inferInsert)[] = []
  const stayRows: (typeof stays.$inferInsert)[] = []
  const nightRows: (typeof stayNights.$inferInsert)[] = []
  const folioRows: (typeof folios.$inferInsert)[] = []
  const postings: Posting[] = []
  const lines: TaxLine[] = []
  const charges: (typeof roomNightCharges.$inferInsert)[] = []
  const paid: { folioId: string; amount: string; date: string }[] = []
  const inventory = new Map<string, number>()
  for (const [index, plan] of planned.entries()) {
    const nights = Math.round(
      (Date.parse(`${plan.departure}T00:00:00Z`) - Date.parse(`${plan.arrival}T00:00:00Z`)) /
        86_400_000,
    )
    const price = priceStay(data, plan.planCode, plan.typeId, plan.arrival, nights)
    if (!price) continue
    const guestId = pool[(options.guestOffset + index * 7) % pool.length] ?? ''
    const lead = Math.floor(next() * 21)
    const earliest = options.past ? context.liveSince : addDays(D, -10)
    const latest = options.past ? plan.arrival : D
    const booked = [addDays(plan.arrival, -lead), earliest].sort().at(-1) ?? earliest
    const bookedOn = booked > latest ? latest : booked
    const period = periodOf(bookedOn)
    const n = (sequence.get(period) ?? (options.past ? 5000 : 7000)) + 1
    sequence.set(period, n)
    const number = reservationNumber(data.prefix, period, n)
    const reservationId = newId()
    const stayId = newId()
    const at = (date: string, time: string) => instantAt(date, time, data.hotel.timeZone)
    const before = (date: Date) => (date > context.seedStartedAt ? context.seedStartedAt : date)
    reservationRows.push({
      id: reservationId,
      organizationId,
      propertyId,
      number,
      status: options.past ? 'checked_out' : 'confirmed',
      source: plan.channel.source,
      channelName: plan.channel.name,
      // Paid at the hotel, as the history's cash shows; references in each channel's own style.
      channelReference: plan.channel.name
        ? plan.channel.name === 'Expedia'
          ? `7${options.seed}${String(index).padStart(6, '0')}`
          : `4${options.seed}${String(index).padStart(6, '0')}`
        : null,
      channelPaidBy: plan.channel.name ? 'hotel' : null,
      guestId,
      guarantee: 'none',
      quotedTotal: price.total,
      bookedByMemberId:
        plan.channel.source === 'ota' || plan.channel.source === 'booking_engine'
          ? null
          : desk.memberId,
      bookedByName:
        plan.channel.source === 'ota'
          ? (plan.channel.name ?? 'Channel')
          : plan.channel.source === 'booking_engine'
            ? 'Booking site'
            : desk.userName,
      bookedAt: before(
        at(
          bookedOn,
          `${String(9 + Math.floor(next() * 9)).padStart(2, '0')}:${String(Math.floor(next() * 60)).padStart(2, '0')}`,
        ),
      ),
      bookedOnBusinessDate: bookedOn,
      arrival: plan.arrival,
      departure: plan.departure,
      idempotencyKey: newId(),
      requestHash: 'seed:analytics',
    })
    const checkedOutAt = before(
      at(
        plan.departure,
        // Out before 10:00, this morning's room check (room-checks.ts).
        `${String(7 + Math.floor(next() * 3)).padStart(2, '0')}:${String(Math.floor(next() * 60)).padStart(2, '0')}`,
      ),
    )
    stayRows.push({
      id: stayId,
      organizationId,
      propertyId,
      reservationId,
      guestId,
      roomTypeId: plan.typeId,
      ratePlanId: price.row.id,
      ratePlanVersion: price.row.version,
      arrival: plan.arrival,
      departure: plan.departure,
      adults: plan.adults,
      status: options.past ? 'checked_out' : 'confirmed',
      quoteHash: 'seed:analytics',
      terms: price.terms,
      cancellationDeadline:
        price.cancellation.kind === 'free_until' ? price.cancellation.deadline : null,
      quotedTotal: price.total,
      roomId: plan.roomId,
      ...(options.past
        ? {
            checkedInAt: at(
              plan.arrival,
              `${String(14 + Math.floor(next() * 6)).padStart(2, '0')}:${String(Math.floor(next() * 60)).padStart(2, '0')}`,
            ),
            checkedInByMemberId: desk.memberId,
            checkedInByName: desk.userName,
            checkedInBusinessDate: plan.arrival,
            checkedOutAt,
            checkedOutByMemberId: desk.memberId,
            checkedOutByName: desk.userName,
            checkedOutBusinessDate: plan.departure,
          }
        : {}),
    })
    const folioId = newId()
    const base = {
      organizationId,
      propertyId,
      folioId,
      byMemberId: desk.memberId,
      byName: desk.userName,
    }
    let total = dec('0')
    for (const night of price.priced) {
      const nightId = newId()
      nightRows.push({ id: nightId, organizationId, propertyId, stayId, ...night.values })
      const key = `${plan.typeId} ${night.values.date}`
      inventory.set(key, (inventory.get(key) ?? 0) + 1)
      if (!options.past) continue
      const posted = postNight(base, night.taxes, night.values.date, nightId)
      postings.push(...posted.postings)
      lines.push(...posted.lines)
      charges.push({
        organizationId,
        propertyId,
        stayId,
        stayNightId: nightId,
        generation: 1,
        postingId: posted.room,
        mealPostingId: posted.meal,
      })
      total = total.plus(night.taxes.gross)
      const rules = data.rules.get(night.values.date) ?? []
      const extras: ['food_drinks' | 'laundry', [number, number, number] | null][] = [
        ['food_drinks', profile.food],
        ['laundry', profile.laundry],
      ]
      // One bill of each kind per stay, on its last night, for the stay's length.
      if (night !== price.priced.at(-1)) continue
      const scale = Math.min(price.priced.length, 3)
      for (const [code, odds] of extras) {
        if (!odds || next() > Math.min(0.9, odds[0] * 1.6)) continue
        const breakdown = taxLines({
          amount: between(next, odds[1] * scale, odds[2] * scale),
          currency: 'NGN',
          pricing: 'inclusive',
          category: code === 'laundry' ? 'laundry' : 'food',
          rules,
        })
        const extra = chargeRows(base, {
          code,
          department: code === 'laundry' ? 'laundry' : 'food',
          breakdown,
          businessDate: night.values.date,
          serviceDate: null,
          stayNightId: null,
          source: 'desk',
        })
        postings.push(extra.posting)
        lines.push(...extra.lines)
        total = total.plus(breakdown.gross)
      }
    }
    if (!options.past) continue
    const last = addDays(plan.departure, -1)
    folioRows.push({
      id: folioId,
      organizationId,
      propertyId,
      reservationId,
      stayId,
      letter: 'A',
      number: `${number}-A`,
      status: 'settled',
      settledAt: at(last, '21:00'),
      settledBusinessDate: last,
    })
    paid.push({ folioId, amount: toAmount(total), date: last })
  }
  await insertAll(reservationRows, (chunk) => tx.insert(reservations).values(chunk))
  await insertAll(stayRows, (chunk) => tx.insert(stays).values(chunk))
  await insertAll(nightRows, (chunk) => tx.insert(stayNights).values(chunk))
  await insertAll(folioRows, (chunk) => tx.insert(folios).values(chunk))
  await insertAll(postings, (chunk) => tx.insert(folioPostings).values(chunk))
  await insertAll(lines, (chunk) => tx.insert(postingTaxLines).values(chunk))
  await insertAll(charges, (chunk) => tx.insert(roomNightCharges).values(chunk))
  const counts = [...inventory.entries()].map(([key, booked]) => {
    const [roomTypeId = '', date = ''] = key.split(' ')
    return { organizationId, propertyId, roomTypeId, date, booked }
  })
  await insertAll(counts, (chunk) =>
    tx
      .insert(roomTypeInventory)
      .values(chunk)
      .onConflictDoUpdate({
        target: [roomTypeInventory.roomTypeId, roomTypeInventory.date],
        set: { booked: sql`${roomTypeInventory.booked} + excluded.booked`, updatedAt: new Date() },
      }),
  )
  if (options.past) await payOnShifts(tx, context, hotel, data, paid)
  return reservationRows.length
}

function postNight(
  base: {
    organizationId: string
    propertyId: string
    folioId: string
    byMemberId: string
    byName: string
  },
  taxes: NightTaxes,
  date: string,
  stayNightId: string,
) {
  const room = chargeRows(base, {
    code: 'room_night',
    department: 'rooms',
    breakdown: taxes.room,
    businessDate: date,
    serviceDate: date,
    stayNightId,
    source: 'room_night',
  })
  const meal = taxes.meal
    ? chargeRows(base, {
        code: 'meal_allocation',
        department: 'food',
        breakdown: taxes.meal,
        businessDate: date,
        serviceDate: date,
        stayNightId,
        source: 'room_night',
      })
    : null
  return {
    postings: meal ? [room.posting, meal.posting] : [room.posting],
    lines: meal ? [...room.lines, ...meal.lines] : room.lines,
    room: room.posting.id as string,
    meal: (meal?.posting.id as string | undefined) ?? null,
  }
}

// One history shift per date at the desk's drawer, 07:00 to 21:30, the guests' cash counted and
// dropped to the safe in full, balanced, and each guest's payment on it.
async function payOnShifts(
  tx: Tx,
  context: AnalyticsSeedContext,
  hotel: AnalyticsSeedContext['hotels'][number],
  data: HotelData,
  paid: { folioId: string; amount: string; date: string }[],
) {
  const { organizationId } = context
  const propertyId = hotel.id
  const desk = hotel.cashier ?? hotel.desk
  const [drawer] = await tx
    .select({ id: cashDrawers.id })
    .from(cashDrawers)
    .where(and(eq(cashDrawers.propertyId, propertyId), eq(cashDrawers.name, hotel.drawer)))
  if (!drawer) throw new Error(`no ${hotel.drawer} at ${data.hotel.name}`)
  const lineList: CountLine[] = await linesFor(tx, { propertyId, terminalIds: [] })
  const byDate = new Map<string, typeof paid>()
  for (const p of paid) byDate.set(p.date, [...(byDate.get(p.date) ?? []), p])
  const numbers = await tx
    .select({ date: cashierShifts.businessDate, n: sql<number>`max(${cashierShifts.number})::int` })
    .from(cashierShifts)
    .where(
      and(
        eq(cashierShifts.propertyId, propertyId),
        inArray(cashierShifts.businessDate, [...byDate.keys()]),
      ),
    )
    .groupBy(cashierShifts.businessDate)
  const taken = new Map(numbers.map((r) => [r.date, r.n]))
  const at = (date: string, time: string) => instantAt(date, time, data.hotel.timeZone)
  const paymentRows: (typeof payments.$inferInsert)[] = []
  const postings: Posting[] = []
  for (const [date, list] of [...byDate.entries()].sort()) {
    const cash = toAmount(list.reduce((sum, p) => sum.plus(p.amount), dec('0')))
    const shiftId = newId()
    const thousands = dec(cash).dividedToIntegerBy(1000).toNumber()
    const notes = {
      ...EMPTY_COUNT,
      '1000': thousands,
      coins: toAmount(dec(cash).minus(thousands * 1000)),
    }
    const closedAt = at(date, '21:30')
    await tx.insert(cashierShifts).values({
      id: shiftId,
      organizationId,
      propertyId,
      drawerId: drawer.id,
      number: (taken.get(date) ?? 0) + 1,
      businessDate: date,
      memberId: desk.memberId,
      memberName: desk.userName,
      status: 'closed',
      openedAt: at(date, '07:00'),
      openingFloat: '0.00',
      openingNotes: EMPTY_COUNT,
      countedAt: at(date, '21:20'),
      countedBusinessDate: date,
      cashCounted: cash,
      totalDifference: '0.00',
      closedAt,
      closedBusinessDate: date,
      closedByMemberId: desk.memberId,
      closedByName: desk.userName,
      floatKept: '0.00',
      dropNgn: cash,
      openIdempotencyKey: newId(),
      countIdempotencyKey: newId(),
      closeIdempotencyKey: newId(),
    })
    await tx.insert(cashierShiftCountLines).values(
      lineList.map((line) => {
        const amount = line.kind === 'cash' && line.currency === 'NGN' ? cash : '0.00'
        return {
          organizationId,
          propertyId,
          shiftId,
          kind: line.kind,
          currency: line.currency,
          posTerminalId: line.posTerminalId,
          notes: line.kind === 'cash' && line.currency === 'NGN' ? notes : null,
          counted: amount,
          expected: amount,
          difference: '0.00',
          countedNgn: amount,
          expectedNgn: amount,
          differenceNgn: '0.00',
        }
      }),
    )
    for (const [i, p] of list.entries()) {
      const paymentId = newId()
      paymentRows.push({
        id: paymentId,
        organizationId,
        propertyId,
        folioId: p.folioId,
        shiftId,
        direction: 'in',
        method: 'cash',
        currency: 'NGN',
        amount: p.amount,
        amountNgn: p.amount,
        byMemberId: desk.memberId,
        byName: desk.userName,
        businessDate: date,
        occurredAt: new Date(at(date, '18:00').getTime() + i * 60_000),
      })
      postings.push({
        organizationId,
        propertyId,
        folioId: p.folioId,
        kind: 'payment',
        description: 'Payment · Cash',
        gross: toAmount(dec(p.amount).negated()),
        net: toAmount(dec(p.amount).negated()),
        businessDate: date,
        paymentId,
        source: 'payment',
        byMemberId: desk.memberId,
        byName: desk.userName,
      })
    }
  }
  await insertAll(paymentRows, (chunk) => tx.insert(payments).values(chunk))
  await insertAll(postings, (chunk) => tx.insert(folioPostings).values(chunk))
}

// The history: before the closes (seedLastNight closes every date since go-live).
export async function seedAnalyticsHistory(
  tx: Tx,
  context: AnalyticsSeedContext,
): Promise<string[]> {
  const D = context.businessDate
  const last = addDays(D, -1)
  let stayCount = 0
  for (const [h, hotel] of context.hotels.entries()) {
    const profile = PROFILES[hotel.key]
    const data = await hotelData(tx, context, hotel.id, last)
    const next = random(1000 + h)
    const busy = await busyRooms(tx, hotel.id, context.liveSince, last)
    const typeOf = new Map(data.types.map((t) => [t.id, t]))
    const typesByCode = new Map(data.types.map((t) => [t.code, t.id]))
    // Room 406 at Victoria Island stays empty: this morning's room check finds it slept in
    // (room-checks.ts).
    const usable = data.rooms.filter((r) => !(hotel.key === 'vi' && r.number === '406'))
    const planned: Planned[] = []
    for (const date of datesFrom(context.liveSince, last)) {
      const taken = busy.get(date) ?? new Set<string>()
      const jitter = (next() - 0.5) * 0.08
      const share = Math.min(
        0.88,
        profile.base + (weekendNight(date) ? profile.weekend : 0) + jitter,
      )
      const target = Math.round(data.rooms.length * share)
      let guard = 0
      while (taken.size < target && guard++ < 400) {
        const length = Math.min(
          pick(next, LENGTHS),
          Math.round((Date.parse(`${D}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000),
        )
        const departure = addDays(date, length)
        const nights = datesFrom(date, addDays(departure, -1))
        const wanted = typesByCode.get(pick(next, Object.entries(profile.types)))
        const free = (room: { id: string }) =>
          nights.every((d) => !(busy.get(d)?.has(room.id) ?? false))
        const room =
          usable.find((r) => r.typeId === wanted && free(r)) ?? usable.find((r) => free(r))
        if (!room) break
        for (const d of nights) {
          const set = busy.get(d) ?? new Set<string>()
          set.add(room.id)
          busy.set(d, set)
        }
        const channel = pick(next, CHANNELS)
        const planCode =
          channel.source === 'ota' ? 'BAR' : pick(next, Object.entries(profile.plans))
        const baseOccupancy = typeOf.get(room.typeId)?.base ?? 2
        planned.push({
          arrival: date,
          departure,
          typeId: room.typeId,
          roomId: room.id,
          channel,
          planCode,
          adults: Math.min(baseOccupancy, next() < 0.4 ? 2 : 1),
        })
      }
    }
    stayCount += await writeStays(tx, context, hotel, data, planned, {
      past: true,
      guestOffset: h * 2000,
      seed: 2000 + h,
    })
  }
  return [
    `Analytics: ${stayCount} stays checked out since go-live at the four hotels, every date closed; sign in as Adaeze and open Analytics`,
  ]
}

// On the books: confirmed reservations for the next 90 nights, at the end of the seed.
export async function seedForwardBookings(
  tx: Tx,
  context: AnalyticsSeedContext,
): Promise<string[]> {
  const D = context.businessDate
  const to = addDays(D, 90)
  let count = 0
  for (const [h, hotel] of context.hotels.entries()) {
    const profile = PROFILES[hotel.key]
    const first = hotel.key === 'vi' ? addDays(D, 31) : addDays(D, 1)
    const data = await hotelData(tx, context, hotel.id, to)
    const sold = await soldByType(tx, hotel.id, first, to)
    const next = random(3000 + h)
    const capacity = new Map<string, number>()
    for (const room of data.rooms) capacity.set(room.typeId, (capacity.get(room.typeId) ?? 0) + 1)
    const typesByCode = new Map(data.types.map((t) => [t.code, t.id]))
    const holds = (typeId: string, date: string) =>
      (sold.get(`${typeId} ${date}`) ?? 0) < Math.floor((capacity.get(typeId) ?? 0) * 0.85)
    const take = (typeId: string, dates: string[]) => {
      for (const d of dates) sold.set(`${typeId} ${d}`, (sold.get(`${typeId} ${d}`) ?? 0) + 1)
    }
    const bookedOn = (date: string) =>
      data.types.reduce((sum, t) => sum + (sold.get(`${t.id} ${date}`) ?? 0), 0)
    const planned: Planned[] = []
    // The pace: more in the next two weeks, thinning out, the festive nights strong.
    const paceOf = (date: string) => {
      const ahead = Math.round(
        (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${D}T00:00:00Z`)) / 86_400_000,
      )
      const md = date.slice(5)
      const festive = ['12-24', '12-25', '12-31'].includes(md)
        ? 0.3
        : ['12-23', '12-26', '12-30', '01-01'].includes(md)
          ? 0.18
          : 0
      const pace =
        ahead <= 14 ? profile.base * (0.8 - ahead * 0.025) : Math.max(0.04, 0.24 - ahead * 0.0025)
      return Math.min(0.85, pace + festive + (weekendNight(date) ? 0.05 : 0))
    }
    for (const date of datesFrom(first, to)) {
      const target = Math.round(data.rooms.length * paceOf(date))
      let guard = 0
      while (bookedOn(date) < target && guard++ < 400) {
        const length = Math.min(
          pick(next, LENGTHS),
          Math.round(
            (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000,
          ),
        )
        const departure = addDays(date, Math.max(1, length))
        const nights = datesFrom(date, addDays(departure, -1))
        const wanted = typesByCode.get(pick(next, Object.entries(profile.types))) ?? ''
        const typeId = nights.every((d) => holds(wanted, d))
          ? wanted
          : data.types.find((t) => nights.every((d) => holds(t.id, d)))?.id
        if (!typeId) break
        take(typeId, nights)
        const channel = pick(next, CHANNELS)
        planned.push({
          arrival: date,
          departure,
          typeId,
          roomId: null,
          channel,
          planCode: channel.source === 'ota' ? 'BAR' : pick(next, Object.entries(profile.plans)),
          adults: next() < 0.4 ? 2 : 1,
        })
      }
    }
    // A corporate group in January: 12 rooms for four nights from the second Monday, at Abuja.
    if (hotel.key === 'abuja') {
      const year = Number(D.slice(0, 4)) + (D.slice(5, 7) === '01' && D.slice(8) < '08' ? 0 : 1)
      let monday = `${year}-01-08`
      while (weekdayOf(monday) !== 1) monday = addDays(monday, 1)
      const nights = datesFrom(monday, addDays(monday, 3))
      const typeId = typesByCode.get('DLK') ?? ''
      if (monday > D && addDays(monday, 3) <= to) {
        for (let i = 0; i < 12 && nights.every((d) => holds(typeId, d)); i++) {
          take(typeId, nights)
          planned.push({
            arrival: monday,
            departure: addDays(monday, 4),
            typeId,
            roomId: null,
            channel: { source: 'corporate', name: null },
            planCode: 'BAR',
            adults: 1,
          })
        }
      }
    }
    count += await writeStays(tx, context, hotel, data, planned, {
      past: false,
      guestOffset: 10_000 + h * 3000,
      seed: 4000 + h,
    })
  }
  return [
    `Analytics: ${count} reservations on the books for the next 90 nights (Victoria Island from night 31), with Christmas, New Year and a January corporate group at Kora Abuja`,
  ]
}
