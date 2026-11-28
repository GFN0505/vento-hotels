// deposits.list (spec: "Deposits held", design #34): every folio with credit whose stay hasn't
// started or never will: upcoming bookings (applied at check-in), cancelled and no-show ones (a
// refund or forfeit decides them). Money received for stays not yet started: not revenue until
// applied. Age from the first payment's business date. A hotel page, server-paginated, 50 a page.
import {
  addDays,
  type DepositRow,
  type DepositsList,
  dec,
  depositAgeBand,
  FOLIO_READERS,
  nightsBetween,
  toAmount,
} from '@vento/shared'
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
  last_name: string
  arrival: string
  status: 'confirmed' | 'cancelled' | 'no_show'
  ended_on: string | null
  balance: string
  first_paid: string | null
  method: 'cash' | 'bank_transfer' | 'pos_terminal' | null
  not_confirmed: boolean
}

const METHOD = { cash: 'Cash', bank_transfer: 'Transfer', pos_terminal: 'POS terminal' } as const

export async function listDeposits(
  db: MoneyDb,
  access: Access,
  input: { propertyId: string; segment: 'all' | 'decision'; page: number; pageSize: number },
): Promise<DepositsList> {
  requireFeature(access, 'front_desk')
  if (!FOLIO_READERS.some((p) => can(access, p))) throw noPermission(READ_ONLY)
  const hotel = await readBookingHotel(db, access, input.propertyId)
  const result = await db.execute<Row>(sql`
    with held as (
      select f.id as folio_id, f.stay_id, f.reservation_id,
        coalesce((select sum(p.gross) from folio_postings p where p.folio_id = f.id), 0) as balance
      from folios f
      join stays s on s.id = f.stay_id
      where f.organization_id = ${access.organizationId}::uuid and f.property_id = ${hotel.id}::uuid
        and s.status in ('confirmed', 'cancelled', 'no_show') and f.status = 'open'
    )
    select h.folio_id, h.stay_id, h.reservation_id, r.number, g.first_name, g.last_name,
      s.arrival::text as arrival, s.status::text as status, r.ended_on_business_date::text as ended_on,
      h.balance::numeric(14,2)::text as balance,
      (select min(p.business_date)::text from payments p where p.folio_id = h.folio_id and p.direction = 'in') as first_paid,
      (select p.method::text from payments p where p.folio_id = h.folio_id and p.direction = 'in' and p.reverses_id is null order by p.created_at limit 1) as method,
      exists (select 1 from payments p where p.folio_id = h.folio_id and p.method = 'bank_transfer'
        and p.direction = 'in' and p.reverses_id is null
        and not exists (select 1 from payment_confirmations c where c.payment_id = p.id)
        and not exists (select 1 from payments v where v.reverses_id = p.id)) as not_confirmed
    from held h
    join stays s on s.id = h.stay_id
    join reservations r on r.id = h.reservation_id
    join guests g on g.id = s.guest_id
    where h.balance < 0
    order by (s.status <> 'confirmed') desc, s.arrival, r.number`)
  const rows: DepositRow[] = result.rows.map((row) => {
    const ageDays = row.first_paid
      ? Math.max(0, nightsBetween(row.first_paid, hotel.businessDate))
      : 0
    const needsDecision = row.status !== 'confirmed'
    return {
      folioId: row.folio_id,
      stayId: row.stay_id,
      reservationId: row.reservation_id,
      number: row.number,
      guestName: `${row.first_name} ${row.last_name}`,
      arrival: row.arrival,
      status: row.status,
      endedOn: row.ended_on,
      held: toAmount(dec(row.balance).negated()),
      paidBy: row.method
        ? `${METHOD[row.method]}${row.not_confirmed ? ' · not confirmed' : ''}`
        : 'Moved from another folio',
      notConfirmed: row.not_confirmed,
      ageDays,
      needsDecision,
    }
  })
  const sum = (list: DepositRow[]) => toAmount(list.reduce((s, r) => s.plus(r.held), dec('0')))
  const filtered = input.segment === 'decision' ? rows.filter((r) => r.needsDecision) : rows
  const start = (input.page - 1) * input.pageSize
  void addDays
  return {
    items: filtered.slice(start, start + input.pageSize),
    page: input.page,
    pageSize: input.pageSize,
    total: filtered.length,
    hotel: { id: hotel.id, name: hotel.name, businessDate: hotel.businessDate },
    stats: {
      held: sum(rows),
      count: rows.length,
      recent: sum(rows.filter((r) => depositAgeBand(r.ageDays) === 'recent')),
      aging: sum(rows.filter((r) => depositAgeBand(r.ageDays) === 'aging')),
      old: sum(rows.filter((r) => depositAgeBand(r.ageDays) === 'old')),
      needsDecision: rows.filter((r) => r.needsDecision).length,
    },
    can: {
      refund: !hotel.archived && can(access, 'payment.take'),
      forfeit: !hotel.archived && can(access, 'deposit.forfeit'),
    },
  }
}
