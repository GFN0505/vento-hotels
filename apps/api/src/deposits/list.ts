// deposits.list (spec: "Deposits held", design #34): every folio with credit whose stay hasn't
// started or never will: upcoming bookings (applied at check-in), cancelled and no-show ones (a
// refund or forfeit decides them). Money received for stays not yet started: not revenue until
// applied. Age from the first payment's business date. A hotel page, server-paginated, 50 a page.
import { type DepositRow, type DepositsList, FOLIO_READERS, toAmount } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { MoneyDb } from '../folios/context.ts'
import { noPermission, READ_ONLY } from '../folios/errors.ts'
import { readBookingHotel } from '../reservations/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'

type Row = {
  folio_id: string
  stay_id: string
  reservation_id: string
  number: string
  first_name: string
  group_label: string | null
  last_name: string
  arrival: string
  status: 'confirmed' | 'cancelled' | 'no_show' | 'checked_out'
  ended_on: string | null
  held: string
  age: number
  method: keyof typeof METHOD | null
  not_confirmed: boolean
  matched: boolean
}

type Stats = {
  held: string
  count: number
  recent: string
  aging: string
  old: string
  decision: number
}

const METHOD = {
  cash: 'Cash',
  bank_transfer: 'Transfer',
  pos_terminal: 'POS terminal',
  paystack_bank_transfer: 'Paystack transfer',
  paystack_card: 'Paystack card',
  // Brick 17: paid on the old system, imported with the booking.
  brought_forward: 'Brought forward',
} as const

export async function listDeposits(
  db: MoneyDb,
  access: Access,
  input: { propertyId: string; segment: 'all' | 'decision'; page: number; pageSize: number },
): Promise<DepositsList> {
  requireFeature(access, 'front_desk')
  if (!FOLIO_READERS.some((p) => can(access, p))) throw noPermission(READ_ONLY)
  const hotel = await readBookingHotel(db, access, input.propertyId)
  // The folios holding credit, with what's held, the first payment's age and whether a decision
  // is needed; paged, counted and summed in SQL.
  const held = sql`
    with held as (
      -- A group's master folio (brick 14) follows the group, not its first room.
      select f.id as folio_id, f.stay_id, f.reservation_id,
        case when f.letter = 'M' then mr.status::text else s.status::text end as status,
        case when f.letter = 'M' then mr.arrival else s.arrival end as arrival,
        -coalesce((select sum(p.gross) from folio_postings p where p.folio_id = f.id), 0) as held,
        greatest(0, ${hotel.businessDate}::date - (select min(p.business_date) from payments p
          where p.folio_id = f.id and p.direction = 'in')) as age
      from folios f
      join stays s on s.id = f.stay_id
      join reservations mr on mr.id = f.reservation_id
      where f.organization_id = ${access.organizationId}::uuid and f.property_id = ${hotel.id}::uuid
        and ((case when f.letter = 'M' then mr.status::text else s.status::text end
              in ('confirmed', 'cancelled', 'no_show') and f.status = 'open')
          -- Brick 11b: a Paystack payment recorded after check-out leaves credit to decide on.
          or (case when f.letter = 'M' then mr.status::text else s.status::text end) = 'checked_out')
    ), credit as (select * from held where held > 0)`
  const segment = input.segment === 'decision' ? sql`where c.status <> 'confirmed'` : sql``
  const [page, counted, totals] = await Promise.all([
    db.execute<Row>(sql`${held}
      select c.folio_id, c.stay_id, c.reservation_id, r.number, g.first_name, g.last_name,
        case when exists (select 1 from folios mf where mf.id = c.folio_id and mf.letter = 'M')
          then r.group_name || ' · master folio'
          when s.name_to_come then r.group_name || ' · name to come' end as group_label,
        c.arrival::text as arrival, c.status, r.ended_on_business_date::text as ended_on,
        c.held::numeric(14,2)::text as held, coalesce(c.age, 0)::int as age,
        (select case when p.method = 'paystack' then 'paystack_' || p.provider_channel else p.method::text end
          from payments p where p.folio_id = c.folio_id and p.direction = 'in'
          and p.reverses_id is null order by p.created_at limit 1) as method,
        exists (select 1 from payments p where p.folio_id = c.folio_id and p.method = 'bank_transfer'
          and p.direction = 'in' and p.reverses_id is null
          and not exists (select 1 from payment_confirmations x where x.payment_id = p.id)
          and not exists (select 1 from payment_matches m where m.payment_id = p.id and m.unmatched_at is null)
          and not exists (select 1 from payments v where v.reverses_id = p.id)) as not_confirmed,
        exists (select 1 from payments p join payment_matches m on m.payment_id = p.id and m.unmatched_at is null
          where p.folio_id = c.folio_id) as matched
      from credit c
      join reservations r on r.id = c.reservation_id
      join stays s on s.id = c.stay_id
      join guests g on g.id = s.guest_id
      ${segment}
      order by (c.status <> 'confirmed') desc, c.arrival, r.number
      limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ n: number }>(sql`${held} select count(*)::int as n from credit c ${segment}`),
    db.execute<Stats>(sql`${held}
      select coalesce(sum(held), 0)::numeric(14,2)::text as held, count(*)::int as count,
        coalesce(sum(held) filter (where coalesce(age, 0) <= 30), 0)::numeric(14,2)::text as recent,
        coalesce(sum(held) filter (where age > 30 and age <= 90), 0)::numeric(14,2)::text as aging,
        coalesce(sum(held) filter (where age > 90), 0)::numeric(14,2)::text as old,
        (count(*) filter (where status <> 'confirmed'))::int as decision
      from credit`),
  ])
  const items: DepositRow[] = page.rows.map((row) => ({
    folioId: row.folio_id,
    stayId: row.stay_id,
    reservationId: row.reservation_id,
    number: row.number,
    guestName: row.group_label ?? `${row.first_name} ${row.last_name}`,
    arrival: row.arrival,
    status: row.status,
    endedOn: row.ended_on,
    held: toAmount(row.held),
    paidBy: row.method
      ? `${METHOD[row.method]}${row.not_confirmed ? ' · not confirmed' : row.matched ? ' · matched' : ''}${row.status === 'checked_out' ? ' · paid after check-out' : ''}`
      : 'Moved from another folio',
    notConfirmed: row.not_confirmed,
    ageDays: row.age,
    needsDecision: row.status !== 'confirmed',
  }))
  const t = totals.rows[0]
  return {
    items,
    page: input.page,
    pageSize: input.pageSize,
    total: counted.rows[0]?.n ?? 0,
    hotel: { id: hotel.id, name: hotel.name, businessDate: hotel.businessDate },
    stats: {
      held: toAmount(t?.held ?? '0'),
      count: t?.count ?? 0,
      recent: toAmount(t?.recent ?? '0'),
      aging: toAmount(t?.aging ?? '0'),
      old: toAmount(t?.old ?? '0'),
      needsDecision: t?.decision ?? 0,
    },
    can: {
      refund: !hotel.archived && can(access, 'payment.take'),
      forfeit: !hotel.archived && can(access, 'deposit.forfeit'),
    },
  }
}
