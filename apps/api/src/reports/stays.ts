// Arrivals, departures and in house for a date (spec: "The reports"). Read from stays' own dates
// and the business dates of their check-in and check-out, so a past date gives the same answer
// every time: in house on a night = checked in on or before it and not checked out by it.
import { dec, MAX_REPORT_ROWS, STATUS_LABELS, type StayStatus, toAmount } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  type Body,
  col,
  type Dates,
  LIVE_SOURCE,
  longDate,
  type Reader,
  row,
  rows,
  stayRange,
  table,
} from './context.ts'

type StayRow = {
  stay_id: string
  reservation_id: string
  number: string
  first_name: string
  last_name: string
  name_to_come: boolean
  group_name: string | null
  company: string | null
  room_type: string
  room: string | null
  plan: string
  arrival: string
  departure: string
  adults: number
  children: number
  status: StayStatus
  // Charges less payments on the stay's own folios (A and B; a group's master folio is apart).
  balance: string
}

export type StayMode = 'arrivals' | 'departures' | 'in_house'

function whereOf(mode: StayMode, date: string) {
  if (mode === 'arrivals') {
    return sql`st.arrival = ${date}::date and st.status <> 'cancelled'`
  }
  if (mode === 'departures') {
    // Still in and due out on the date, or checked out on it (early, late or on time).
    return sql`((st.departure = ${date}::date and st.status = 'checked_in')
      or st.checked_out_business_date = ${date}::date)`
  }
  return sql`st.checked_in_business_date <= ${date}::date
    and (st.checked_out_business_date is null or st.checked_out_business_date > ${date}::date)
    and st.status in ('checked_in', 'checked_out')`
}

export async function staysOn(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  mode: StayMode,
  date: string,
): Promise<StayRow[]> {
  return rows<StayRow>(
    db,
    sql`select st.id as stay_id, st.reservation_id, re.number, g.first_name, g.last_name,
        st.name_to_come, re.group_name,
        (select a.name from corporate_accounts a
          where a.id = coalesce(st.bill_to_account_id, re.corporate_account_id)) as company,
        rt.name as room_type, rm.number as room, rp.name as plan,
        st.arrival::text as arrival, st.departure::text as departure, st.adults, st.children,
        st.status,
        coalesce((select sum(p.gross) from folio_postings p join folios f on f.id = p.folio_id
          where f.stay_id = st.id and f.letter <> 'M'), 0)::numeric(14,2)::text as balance
      from stays st
      join reservations re on re.id = st.reservation_id
      join guests g on g.id = st.guest_id
      join room_types rt on rt.id = st.room_type_id
      join rate_plans rp on rp.id = st.rate_plan_id
      left join rooms rm on rm.id = st.room_id
      where st.organization_id = ${access.organizationId}::uuid
        and st.property_id = ${hotel.id}::uuid and ${whereOf(mode, date)}
      order by rm.number nulls last, re.number
      limit ${MAX_REPORT_ROWS}`,
  )
}

export const guestOf = (s: Pick<StayRow, 'name_to_come' | 'first_name' | 'last_name'>) =>
  s.name_to_come ? 'Name to come' : `${s.first_name} ${s.last_name}`

const people = (s: StayRow) => (s.children ? `${s.adults} + ${s.children}` : String(s.adults))
const nights = (s: StayRow) =>
  String(Math.round((Date.parse(s.departure) - Date.parse(s.arrival)) / 86_400_000))
const owed = (balance: string) => (dec(balance).greaterThan(0) ? balance : '0.00')
const credit = (balance: string) =>
  dec(balance).lessThan(0) ? toAmount(dec(balance).neg()) : '0.00'
const sumOf = (list: StayRow[], pick: (s: StayRow) => string) =>
  toAmount(list.reduce((sum, s) => sum.plus(pick(s)), dec('0')))

export async function stayReport(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  mode: StayMode,
  dates: Dates,
): Promise<Body> {
  const date = dates.date as string
  const list = await staysOn(db, access, hotel, mode, date)
  const guests = list.reduce((n, s) => n + s.adults + s.children, 0)
  const base = (s: StayRow) => ({
    room: s.room ?? 'Not assigned',
    guest: guestOf(s),
    number: s.number,
    type: s.room_type,
    party: people(s),
    company: s.company ?? s.group_name,
  })
  const source = LIVE_SOURCE(hotel)
  const when = longDate(date)
  if (mode === 'arrivals') {
    const inHouse = list.filter((s) => s.status !== 'confirmed' && s.status !== 'no_show').length
    const noShows = list.filter((s) => s.status === 'no_show').length
    return {
      figures: [
        {
          label: 'Arrivals',
          value: String(list.length),
          kind: 'count',
          context: `${guests} guests`,
          tone: null,
        },
        { label: 'Checked in', value: String(inHouse), kind: 'count', context: null, tone: null },
        {
          label: 'Still to come',
          value: String(list.length - inHouse - noShows),
          kind: 'count',
          context: null,
          tone: null,
        },
        {
          label: 'Deposits received',
          value: sumOf(list, (s) => credit(s.balance)),
          kind: 'money',
          context: null,
          tone: null,
        },
      ],
      tables: [
        table(
          [
            col('room', 'Room'),
            col('guest', 'Guest'),
            col('number', 'Reservation'),
            col('type', 'Room type'),
            col('plan', 'Rate plan'),
            col('nights', 'Nights', 'count'),
            col('party', 'Guests'),
            col('company', 'Company or group'),
            col('status', 'Status'),
            col('deposit', 'Deposit received', 'money'),
          ],
          list.map((s) =>
            row(
              {
                ...base(s),
                plan: s.plan,
                nights: nights(s),
                status: STATUS_LABELS[s.status],
                deposit: credit(s.balance),
              },
              { reservationId: s.reservation_id, tone: s.status === 'no_show' ? 'rose' : null },
            ),
          ),
          { empty: `No arrivals on ${when}.` },
        ),
      ],
      notes: [],
      source,
      empty: null,
    }
  }
  if (mode === 'departures') {
    const out = list.filter((s) => s.status === 'checked_out').length
    return {
      figures: [
        {
          label: 'Departures',
          value: String(list.length),
          kind: 'count',
          context: `${guests} guests`,
          tone: null,
        },
        { label: 'Checked out', value: String(out), kind: 'count', context: null, tone: null },
        {
          label: 'Still in',
          value: String(list.length - out),
          kind: 'count',
          context: null,
          tone: list.length - out ? 'amber' : null,
        },
        {
          label: 'Balances owed',
          value: sumOf(list, (s) => owed(s.balance)),
          kind: 'money',
          context: null,
          tone: null,
        },
      ],
      tables: [
        table(
          [
            col('room', 'Room'),
            col('guest', 'Guest'),
            col('number', 'Reservation'),
            col('type', 'Room type'),
            col('stay', 'Stay'),
            col('company', 'Company or group'),
            col('status', 'Status'),
            col('balance', 'Balance', 'signed'),
          ],
          list.map((s) =>
            row(
              {
                ...base(s),
                stay: stayRange(s.arrival, s.departure),
                status: STATUS_LABELS[s.status],
                balance: s.balance,
              },
              { reservationId: s.reservation_id },
            ),
          ),
          { empty: `No departures on ${when}.` },
        ),
      ],
      notes: ['Balance: charges less payments on the stay’s folios (a minus is credit).'],
      source,
      empty: null,
    }
  }
  return {
    figures: [
      {
        label: 'Rooms occupied',
        value: String(list.length),
        kind: 'count',
        context: null,
        tone: null,
      },
      { label: 'Guests', value: String(guests), kind: 'count', context: null, tone: null },
      {
        label: 'Balances owed',
        value: sumOf(list, (s) => owed(s.balance)),
        kind: 'money',
        context: null,
        tone: null,
      },
    ],
    tables: [
      table(
        [
          col('room', 'Room'),
          col('guest', 'Guest'),
          col('number', 'Reservation'),
          col('type', 'Room type'),
          col('stay', 'Stay'),
          col('party', 'Guests'),
          col('company', 'Company or group'),
          col('balance', 'Balance', 'signed'),
        ],
        list.map((s) =>
          row(
            { ...base(s), stay: stayRange(s.arrival, s.departure), balance: s.balance },
            { reservationId: s.reservation_id },
          ),
        ),
        { empty: `Nobody in house on the night of ${when}.` },
      ),
    ],
    notes: [
      'Balance: charges less payments on the stay’s folios (a minus is credit). Balances are as of now.',
    ],
    source,
    empty: null,
  }
}
