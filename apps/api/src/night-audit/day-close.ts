// Step 4 (spec: "Step 4: reports (the day close)", decision 0036): the figures of a closed business
// date, built inside the roll's transaction so they and the date move together. Counts and amounts
// only: no guest names, contact details or ID data. Every figure is read from append-only, dated
// rows (postings, payments, invoices, receipts), so the books can be built from them in Stage 5;
// what can't be rebuilt later (who was in house, deposits held, the owning company that day) is
// frozen here.
//
// The reconciliation: for guest folios and the city ledger, brought forward (the previous close's
// carried forward, or everything before D on the first close) + the day's movement must equal the
// carried forward computed afresh from every row dated on or before D. Rows are dated and never
// changed, so this only fails on a defect (a row dated into a closed day); the roll then refuses.
import { ORPCError } from '@orpc/server'
import { addDays, type DayCloseFigures, type DayCloseFiguresV2, dec, toAmount } from '@vento/shared'
import { and, desc, eq, lt, sql } from 'drizzle-orm'
import { booksFrom, channelsOn, windowOf } from '../analytics/books.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import type { Hotel } from '../finance/context.ts'
import type { Access } from '../tenancy/access.ts'
import type { Reader } from './context.ts'

type Scope = { organizationId: string; propertyId: string }
type Row = Record<string, unknown>

async function rows<T extends Row>(db: Reader, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(query)).rows as T[]
}

const amt = (value: unknown) => toAmount(String(value ?? '0'))
const int = (value: unknown) => Number(value ?? 0)

async function roomFigures(db: Reader, s: Scope, D: string) {
  const [r] = await rows<Row>(
    db,
    sql`select
      (select count(*) from rooms where property_id = ${s.propertyId}::uuid and archived_at is null) as active,
      (select count(*) from room_out_of_order o join rooms r on r.id = o.room_id
         where o.property_id = ${s.propertyId}::uuid and o.status = 'active' and r.archived_at is null
           and o.from_date <= ${D}::date and ${D}::date < o.back_in_service) as ooo,
      (select count(*) from stay_nights n join room_night_charges c on c.stay_night_id = n.id
         and c.reversal_posting_id is null where n.property_id = ${s.propertyId}::uuid and n.date = ${D}::date) as occupied,
      (select coalesce(sum(st.adults + st.children), 0) from stay_nights n join stays st on st.id = n.stay_id
         join room_night_charges c on c.stay_night_id = n.id and c.reversal_posting_id is null
         where n.property_id = ${s.propertyId}::uuid and n.date = ${D}::date) as guests,
      (select count(*) from stays where property_id = ${s.propertyId}::uuid and checked_in_business_date = ${D}::date) as arrivals,
      (select count(*) from stays where property_id = ${s.propertyId}::uuid and checked_out_business_date = ${D}::date) as departures,
      (select count(*) from stays st join reservations re on re.id = st.reservation_id
         where st.property_id = ${s.propertyId}::uuid and st.status = 'no_show' and re.ended_on_business_date = ${D}::date) as no_shows,
      (select count(*) from stays st join reservations re on re.id = st.reservation_id
         where st.property_id = ${s.propertyId}::uuid and st.status = 'cancelled' and re.ended_on_business_date = ${D}::date) as cancellations,
      (select coalesce(sum(p.net + p.rounding), 0) from folio_postings p
         where p.property_id = ${s.propertyId}::uuid and p.charge_code = 'room_night' and p.service_date = ${D}::date) as room_revenue`,
  )
  const active = int(r?.active)
  const outOfOrder = int(r?.ooo)
  const available = Math.max(0, active - outOfOrder)
  const occupied = int(r?.occupied)
  const roomRevenue = dec(String(r?.room_revenue ?? '0'))
  return {
    active,
    outOfOrder,
    available,
    occupied,
    guestsInHouse: int(r?.guests),
    arrivals: int(r?.arrivals),
    departures: int(r?.departures),
    noShows: int(r?.no_shows),
    cancellations: int(r?.cancellations),
    occupancyPercent: available
      ? dec(String(occupied)).div(available).times(100).toFixed(1)
      : '0.0',
    adr: occupied ? toAmount(roomRevenue.div(occupied)) : '0.00',
    revpar: available ? toAmount(roomRevenue.div(available)) : '0.00',
    roomRevenue: toAmount(roomRevenue),
  }
}

// Guest folios: every posting's gross (charges +, payments −). City ledger: invoices issued less
// voided, less receipts kept, less credit notes approved and WHT deducted (Stage 5 brick 3: a credit
// note at its invoice's hotel, WHT at its receipt's, as the day journal posts them). Each "through" a date, or "on" it. An imported opening invoice counts
// at its own hotel, from the business date it was imported on: the first close brings forward those
// imported before go-live (going-live step 13, decision 0036), and a later one is that day's
// movement. One brought in before opening invoices named a hotel (15 Dec 2026) and still without
// one counts at the hotel it was imported at, as it always has; the demo's seeded ones (no import)
// were never in a day close and stay out, so no closed day changes.
const folioTotal = (s: Scope, cmp: ReturnType<typeof sql>) =>
  sql`select coalesce(sum(gross), 0) as v from folio_postings where property_id = ${s.propertyId}::uuid and ${cmp}`

const atHotel = (s: Scope) =>
  sql`((property_id = ${s.propertyId}::uuid and (kind = 'stay' or import_job_id is not null)) or (property_id is null and import_job_id in (select id from import_jobs where property_id = ${s.propertyId}::uuid)))`

function ledgerTotal(s: Scope, on: (col: string) => ReturnType<typeof sql>) {
  return sql`select
    coalesce((select sum(amount) from city_ledger_invoices where ${atHotel(s)} and ${on('business_date')}), 0)
    - coalesce((select sum(amount) from city_ledger_invoices where ${atHotel(s)} and status = 'void' and ${on('void_business_date')}), 0)
    - coalesce((select sum(amount) from city_ledger_receipts where property_id = ${s.propertyId}::uuid and ${on('business_date')}), 0)
    + coalesce((select sum(amount) from city_ledger_receipts where property_id = ${s.propertyId}::uuid and release_kind is not null and ${on('coalesce(reverse_business_date, business_date)')}), 0)
    - coalesce((select sum(amount) from credit_notes where property_id = ${s.propertyId}::uuid and status = 'approved' and ${on('business_date')}), 0)
    - coalesce((select sum(amount) from city_ledger_wht where property_id = ${s.propertyId}::uuid and ${on('business_date')}), 0)
    + coalesce((select sum(amount) from city_ledger_wht where property_id = ${s.propertyId}::uuid and released_at is not null and ${on('release_business_date')}), 0)
    as v`
}

const through = (D: string) => (col: string) => sql`${sql.raw(col)} <= ${D}::date`
const onDay = (D: string) => (col: string) => sql`${sql.raw(col)} = ${D}::date`
const before = (D: string) => (col: string) => sql`${sql.raw(col)} < ${D}::date`

async function one(db: Reader, query: ReturnType<typeof sql>) {
  const [r] = await rows<Row>(db, query)
  return amt(r?.v)
}

async function balances(db: Reader, s: Scope, D: string) {
  const [previous] = await db
    .select({ figures: dayCloses.figures })
    .from(dayCloses)
    .where(and(eq(dayCloses.propertyId, s.propertyId), lt(dayCloses.businessDate, D)))
    .orderBy(desc(dayCloses.businessDate))
    .limit(1)
  const carried = (key: string) =>
    (previous?.figures as DayCloseFigures | undefined)?.balances.find((b) => b.key === key)
      ?.carriedForward
  const guest = {
    key: 'guest_folios' as const,
    label: 'Guest folios',
    broughtForward:
      carried('guest_folios') ?? (await one(db, folioTotal(s, sql`business_date < ${D}::date`))),
    movement: await one(db, folioTotal(s, sql`business_date = ${D}::date`)),
    carriedForward: await one(db, folioTotal(s, sql`business_date <= ${D}::date`)),
  }
  const ledger = {
    key: 'city_ledger' as const,
    label: 'City ledger',
    broughtForward: carried('city_ledger') ?? (await one(db, ledgerTotal(s, before(D)))),
    movement: await one(db, ledgerTotal(s, onDay(D))),
    carriedForward: await one(db, ledgerTotal(s, through(D))),
  }
  const list = [guest, ledger]
  const off = list.find((b) => !dec(b.broughtForward).plus(b.movement).equals(b.carriedForward))
  return { list, off }
}

// The next 30 and 90 nights as booked at the close (Analytics' "same time last year", a year on).
// An analytics figure never stops the audit: a hotel whose taxes aren't fully set up can't price its
// books, so they're kept as unknown (null), which every reader already shows as "not kept".
async function onTheBooks(
  db: Reader,
  books: { hotel: Hotel; access: Pick<Access, 'organizationId'> },
  D: string,
) {
  try {
    const nights = await booksFrom(db, books.access, books.hotel, addDays(D, 1), 90)
    return { next30: windowOf(nights, 30), next90: windowOf(nights, 90) }
  } catch (error) {
    if (error instanceof ORPCError && error.data?.code === 'TAXES_NOT_SET_UP') return null
    throw error
  }
}

export async function buildFigures(
  db: Reader,
  s: Scope,
  D: string,
  books: { hotel: Hotel; access: Pick<Access, 'organizationId'> },
): Promise<{ figures: DayCloseFiguresV2; off: { label: string; difference: string } | null }> {
  const rooms = await roomFigures(db, s, D)
  // Room nights charged on D (by the audit, its catch-up, or a check-out), read from the charges
  // themselves rather than the run's counters.
  const [nights] = await rows<Row>(
    db,
    sql`select count(distinct c.stay_id) as stays, count(*) as nights,
        coalesce(sum(p.gross + coalesce(m.gross, 0)), 0) as gross
      from room_night_charges c join folio_postings p on p.id = c.posting_id
      left join folio_postings m on m.id = c.meal_posting_id
      where c.property_id = ${s.propertyId}::uuid and c.reversal_posting_id is null
        and p.business_date = ${D}::date`,
  )
  const posted = {
    stays: int(nights?.stays),
    nights: int(nights?.nights),
    gross: amt(nights?.gross),
  }
  const revenue = await rows<Row>(
    db,
    sql`select coalesce(department, 'other') as department, source, sum(net + rounding) as net, sum(rounding) as rounding
      from folio_postings where property_id = ${s.propertyId}::uuid and business_date = ${D}::date and kind = 'charge'
      group by 1, 2 order by 1, 2`,
  )
  const [corr] = await rows<Row>(
    db,
    sql`select coalesce(sum(net + rounding), 0) as v from folio_postings
      where property_id = ${s.propertyId}::uuid and business_date = ${D}::date and kind = 'reversal'
        and coalesce(charge_code, '') <> ''`,
  )
  const taxes = await rows<Row>(
    db,
    sql`select t.name, t.kind, t.rate_percent, t.tax_rate_id, sum(t.base) as base, sum(t.amount) as amount
      from posting_tax_lines t join folio_postings p on p.id = t.posting_id
      where p.property_id = ${s.propertyId}::uuid and p.business_date = ${D}::date
      group by 1, 2, 3, 4 order by min(t.position), 1`,
  )
  const payments = await rows<Row>(
    db,
    sql`select method, direction, count(*) as n, sum(amount_ngn) as amount
      from payments where property_id = ${s.propertyId}::uuid and business_date = ${D}::date
      group by 1, 2 order by 1, 2`,
  )
  const foreign = await rows<Row>(
    db,
    sql`select currency, sum(case when direction = 'in' then amount else -amount end) as amount
      from payments where property_id = ${s.propertyId}::uuid and business_date = ${D}::date
        and method = 'cash' and currency <> 'NGN' group by 1 order by 1`,
  )
  const [noShow] = await rows<Row>(
    db,
    sql`select
      (select coalesce(sum(gross), 0) from folio_postings where property_id = ${s.propertyId}::uuid
         and business_date = ${D}::date and source = 'penalty' and kind = 'charge') as charged,
      (select count(*) from penalties where property_id = ${s.propertyId}::uuid and kind = 'no_show'
         and status = 'waived' and waiver_business_date = ${D}::date) as waived,
      (select coalesce(array_agg(distinct re.number order by re.number), '{}') from stays st
         join reservations re on re.id = st.reservation_id
         where st.property_id = ${s.propertyId}::uuid and st.status = 'no_show'
           and re.ended_on_business_date = ${D}::date) as numbers`,
  )
  const shifts = await rows<Row>(
    db,
    sql`select s.number, d.name as drawer, s.member_name, s.total_difference,
        case when s.closed_by_member_id is not null and s.closed_by_member_id <> s.member_id then s.closed_by_name end as closed_by
      from cashier_shifts s join cash_drawers d on d.id = s.drawer_id
      where s.property_id = ${s.propertyId}::uuid and s.closed_business_date = ${D}::date
      order by s.closed_at`,
  )
  const [ledger] = await rows<Row>(
    db,
    sql`select
      (select coalesce(sum(amount), 0) from city_ledger_invoices where property_id = ${s.propertyId}::uuid and kind = 'stay' and business_date = ${D}::date) as invoiced,
      (select count(*) from city_ledger_invoices where property_id = ${s.propertyId}::uuid and kind = 'stay' and business_date = ${D}::date) as invoices,
      (select coalesce(sum(amount), 0) from city_ledger_receipts where property_id = ${s.propertyId}::uuid and business_date = ${D}::date) as received`,
  )
  // Credit on the folios of stays not yet arrived: deposits held at the close.
  const [held] = await rows<Row>(
    db,
    sql`select coalesce(sum(greatest(-b.balance, 0)), 0) as v from (
        select f.stay_id, sum(p.gross) as balance from folio_postings p join folios f on f.id = p.folio_id
        join stays st on st.id = f.stay_id
        where p.property_id = ${s.propertyId}::uuid and st.status = 'confirmed' and p.business_date <= ${D}::date
        group by f.stay_id) b`,
  )
  const { list, off } = await balances(db, s, D)
  const revenueRows = revenue.map((r) => ({
    department: String(r.department),
    source: String(r.source),
    net: amt(r.net),
  }))
  const corrections = amt(corr?.v)
  const figures: DayCloseFiguresV2 = {
    schemaVersion: 2,
    rooms,
    channels: await channelsOn(db, s.propertyId, D),
    onTheBooks: await onTheBooks(db, books, D),
    posted,
    revenue: revenueRows,
    revenueNet: toAmount(revenueRows.reduce((sum, r) => sum.plus(r.net), dec(corrections))),
    rounding: toAmount(revenue.reduce((sum, r) => sum.plus(String(r.rounding ?? '0')), dec('0'))),
    corrections,
    taxes: taxes.map((t) => ({
      name: String(t.name),
      kind: String(t.kind),
      ratePercent: dec(String(t.rate_percent)).toString(),
      taxRateId: String(t.tax_rate_id),
      base: amt(t.base),
      amount: amt(t.amount),
    })),
    payments: payments.map((p) => ({
      method: String(p.method),
      direction: p.direction === 'out' ? ('out' as const) : ('in' as const),
      count: int(p.n),
      amountNgn: amt(p.amount),
    })),
    foreignCash: foreign.map((f) => ({ currency: String(f.currency), amount: amt(f.amount) })),
    noShows: {
      count: rooms.noShows,
      charged: amt(noShow?.charged),
      waived: int(noShow?.waived),
      numbers: (noShow?.numbers as string[] | undefined) ?? [],
    },
    shifts: shifts.map((sh) => ({
      number: int(sh.number),
      drawerName: String(sh.drawer),
      cashierName: String(sh.member_name),
      difference: amt(sh.total_difference),
      closedByName: sh.closed_by ? String(sh.closed_by) : null,
    })),
    cityLedger: {
      invoiced: amt(ledger?.invoiced),
      invoices: int(ledger?.invoices),
      received: amt(ledger?.received),
    },
    depositsHeld: amt(held?.v),
    balances: list,
    balanced: off === undefined,
  }
  return {
    figures,
    off: off
      ? {
          label: off.label.toLowerCase(),
          difference: toAmount(
            dec(off.carriedForward).minus(dec(off.broughtForward).plus(off.movement)).abs(),
          ),
        }
      : null,
  }
}
