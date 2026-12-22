// What a day close keeps for Analytics (figures version 2), and the live "on the books" read:
// - channels: the day's occupied nights and room revenue by the stay's reservation source (OTAs by
//   name), read the way the close counts rooms.occupied and its room revenue, so they add up;
// - the books: confirmed and in-house room nights from a date on, with rooms available (active rooms
//   less out of order already scheduled) and room revenue net of taxes, as each night was priced.
import {
  addDays,
  type DayCloseChannel as Channel,
  type Decimal,
  dec,
  nightTaxes,
  toAmount,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { Hotel } from '../finance/context.ts'
import { rulesByNight } from '../finance/taxes.ts'
import type { Reader } from '../folios/context.ts'
import type { Access } from '../tenancy/access.ts'

type Row = Record<string, unknown>

async function rows<T extends Row>(db: Reader, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(query)).rows as T[]
}

// The channels of business date D at a hotel. With `asAt` (the backfill), only what existed when D
// closed: charges and reversals dated on or before it.
export async function channelsOn(
  db: Reader,
  propertyId: string,
  D: string,
  asAt?: string,
): Promise<Channel[]> {
  const live = asAt
    ? sql`p.business_date <= ${asAt}::date and (c.reversal_posting_id is null or exists (
        select 1 from folio_postings r where r.id = c.reversal_posting_id and r.business_date > ${asAt}::date))`
    : sql`c.reversal_posting_id is null`
  const dated = asAt ? sql`and p.business_date <= ${asAt}::date` : sql``
  const list = await rows<{ source: string; name: string | null; nights: string; revenue: string }>(
    db,
    sql`select source, name, sum(nights)::int as nights, sum(revenue)::text as revenue from (
        select re.source::text as source, re.channel_name as name, count(*) as nights, 0::numeric as revenue
        from stay_nights n join room_night_charges c on c.stay_night_id = n.id
        join folio_postings p on p.id = c.posting_id
        join stays st on st.id = n.stay_id join reservations re on re.id = st.reservation_id
        where n.property_id = ${propertyId}::uuid and n.date = ${D}::date and ${live}
        group by 1, 2
        union all
        select re.source::text, re.channel_name, 0, sum(p.net + p.rounding)
        from folio_postings p join folios f on f.id = p.folio_id
        join stays st on st.id = f.stay_id join reservations re on re.id = st.reservation_id
        where p.property_id = ${propertyId}::uuid and p.charge_code = 'room_night'
          and p.service_date = ${D}::date ${dated}
        group by 1, 2
      ) x group by 1, 2 order by 1, 2`,
  )
  return list
    .map((r) => ({
      source: r.source,
      channelName: r.name,
      nights: Number(r.nights),
      roomRevenue: toAmount(r.revenue ?? '0'),
    }))
    .filter((c) => c.nights !== 0 || !dec(c.roomRevenue).isZero())
}

export type BookedNight = { date: string; booked: number; available: number; roomRevenue: Decimal }

// The next `nights` nights from `from` (inclusive) at one hotel.
export async function booksFrom(
  db: Reader,
  access: Pick<Access, 'organizationId'>,
  hotel: Hotel,
  from: string,
  nights: number,
): Promise<BookedNight[]> {
  const to = addDays(from, nights - 1)
  const [rooms] = await rows<{ active: number }>(
    db,
    sql`select count(*)::int as active from rooms where property_id = ${hotel.id}::uuid and archived_at is null`,
  )
  const ooo = await rows<{ date: string; n: number }>(
    db,
    sql`select d::date::text as date, count(*)::int as n
      from room_out_of_order o join rooms r on r.id = o.room_id
      cross join generate_series(${from}::date, ${to}::date, interval '1 day') d
      where o.property_id = ${hotel.id}::uuid and o.status = 'active' and r.archived_at is null
        and o.from_date <= d::date and d::date < o.back_in_service
      group by 1`,
  )
  const booked = await rows<{
    date: string
    sold: string
    extra: string
    meal: string
    inclusive: boolean | null
    n: number
  }>(
    db,
    // Alike nights grouped: each price is taxed once, however many rooms sell at it.
    sql`select n.date::text as date, n.sold_price::text as sold, n.extra_adult::text as extra,
        n.meal_allocation::text as meal, (st.terms->>'pricesIncludeTaxes')::boolean as inclusive,
        count(*)::int as n
      from stay_nights n join stays st on st.id = n.stay_id
      where n.property_id = ${hotel.id}::uuid and st.status in ('confirmed', 'checked_in')
        and n.date between ${from}::date and ${to}::date
      group by 1, 2, 3, 4, 5`,
  )
  const rules =
    booked.length > 0
      ? await rulesByNight(db, access, hotel, [...new Set(booked.map((b) => b.date))])
      : new Map()
  const out = new Map<string, BookedNight>()
  const offOn = new Map(ooo.map((o) => [o.date, o.n]))
  for (let i = 0; i < nights; i++) {
    const date = addDays(from, i)
    out.set(date, {
      date,
      booked: 0,
      available: Math.max(0, (rooms?.active ?? 0) - (offOn.get(date) ?? 0)),
      roomRevenue: dec('0'),
    })
  }
  for (const b of booked) {
    const slot = out.get(b.date)
    if (!slot) continue
    const taxes = nightTaxes(
      { soldPrice: b.sold, extraAdult: b.extra, mealAllocation: b.meal },
      rules.get(b.date) ?? [],
      b.inclusive ?? true,
    )
    slot.booked += b.n
    // The room part only, as room revenue is posted (meals included are food).
    slot.roomRevenue = slot.roomRevenue.plus(
      dec(taxes.room.net).plus(taxes.room.rounding).times(b.n),
    )
  }
  return [...out.values()]
}

export function windowOf(list: readonly BookedNight[], nights: number) {
  const part = list.slice(0, nights)
  return {
    nights: part.reduce((n, b) => n + b.booked, 0),
    available: part.reduce((n, b) => n + b.available, 0),
    roomRevenue: toAmount(part.reduce((sum, b) => sum.plus(b.roomRevenue), dec('0'))),
  }
}
