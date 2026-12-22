// Restaurant and bar for Home: the F&B manager's service today (open bills and covers per outlet,
// tickets at the pass, 86'd items, voids and comps with who did them) and a waiter's own checks.
// The same rows the table map, the kitchen display and the voids report read; counts only.
import { addDays, type HomeWork, instantAt, POS_MENU_READERS } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { type Access, can } from '../../tenancy/access.ts'
import { canAny, type Db, isOn, type WorkHotel } from './gate.ts'

type PosWork = NonNullable<HomeWork['pos']>
type MyTables = NonNullable<HomeWork['myTables']>

const OVER_MINUTES = 90

export const readsPos = (access: Access) =>
  isOn(access, 'restaurant_pos') && canAny(access, POS_MENU_READERS)

// Voids and comps name the staff who made them: only for people who read leakage or approve voids
// after a ticket is sent (the F&B manager), never for everyone who reads the menu.
export const seesCorrections = (access: Access) =>
  can(access, 'leakage.view') || can(access, 'pos.void_after_send')

type Correction = { name: string; voids: number; comps: number }

async function correctionsAt(db: Db, access: Access, hotel: WorkHotel): Promise<Correction[]> {
  if (!seesCorrections(access)) return []
  return rowsOf<Correction>(
    db,
    sql`select coalesce(u.name, l.comped_by_name, 'Someone') as name,
          count(*) filter (where l.voided_at is not null)::int as voids,
          count(*) filter (where l.comped_at is not null)::int as comps
        from pos_check_lines l
        join pos_checks c on c.id = l.check_id
        left join members m on m.id = coalesce(l.voided_by_member_id, l.comped_by_member_id)
        left join users u on u.id = m.user_id
        where l.organization_id = ${access.organizationId}::uuid and l.property_id = ${hotel.id}::uuid
          and c.business_date = ${hotel.businessDate}::date
          and (l.voided_at is not null or l.comped_at is not null)
        group by 1 order by count(*) desc, 1`,
  )
}

type OpenCheck = {
  id: string
  outlet_id: string
  outlet: string
  closes_at: string
  status: 'open' | 'billed'
  covers: number
  business_date: string
}

async function rowsOf<T>(db: Db, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = await db.execute(query)
  return result.rows as T[]
}

// A bill still open after its outlet's closing time ("Closes at" before 06:00 is after midnight).
export function pastClosing(
  check: { business_date: string; closes_at: string },
  timeZone: string,
  now: Date,
): boolean {
  const day = check.closes_at < '06:00' ? addDays(check.business_date, 1) : check.business_date
  return now > instantAt(day, check.closes_at, timeZone)
}

export async function posWork(
  db: Db,
  access: Access,
  hotel: WorkHotel,
  now: Date,
): Promise<PosWork | null> {
  if (!readsPos(access)) return null
  const org = access.organizationId
  const [open, today, tickets, unavailable, corrections] = await Promise.all([
    rowsOf<OpenCheck>(
      db,
      sql`select c.id, c.outlet_id, o.name as outlet, o.closes_at, c.status, c.covers,
            c.business_date::text as business_date
          from pos_checks c join pos_outlets o on o.id = c.outlet_id
          where c.organization_id = ${org}::uuid and c.property_id = ${hotel.id}::uuid
            and c.status in ('open', 'billed')`,
    ),
    rowsOf<{ outlet_id: string; outlet: string; covers: number; checks: number }>(
      db,
      sql`select o.id as outlet_id, o.name as outlet,
            coalesce(sum(c.covers) filter (where c.id is not null), 0)::int as covers,
            count(c.id)::int as checks
          from pos_outlets o
          left join pos_checks c on c.outlet_id = o.id and c.business_date = ${hotel.businessDate}::date
            and c.status <> 'merged' and c.split_from_id is null
          where o.organization_id = ${org}::uuid and o.property_id = ${hotel.id}::uuid
            and o.archived_at is null
          group by o.id, o.name order by o.name`,
    ),
    rowsOf<{ n: number; oldest: Date | null }>(
      db,
      sql`select count(*)::int as n, min(sent_at) as oldest from pos_tickets
          where organization_id = ${org}::uuid and property_id = ${hotel.id}::uuid
            and kind = 'order' and bumped_at is null`,
    ),
    rowsOf<{ n: number }>(
      db,
      sql`select count(*)::int as n from pos_items
          where organization_id = ${org}::uuid and property_id = ${hotel.id}::uuid
            and archived_at is null and not available`,
    ),
    correctionsAt(db, access, hotel),
  ])
  const openAt = (outletId: string) => open.filter((c) => c.outlet_id === outletId).length
  return {
    openBills: open.length,
    billed: open.filter((c) => c.status === 'billed').length,
    covers: today.reduce((sum, o) => sum + o.covers, 0),
    pastClosing: open.filter((c) => pastClosing(c, hotel.timeZone, now)).length,
    ticketsAtPass: tickets[0]?.n ?? 0,
    oldestTicketAt: tickets[0]?.oldest ? new Date(tickets[0].oldest).toISOString() : null,
    unavailable: unavailable[0]?.n ?? 0,
    voids: corrections.reduce((sum, c) => sum + c.voids, 0),
    comps: corrections.reduce((sum, c) => sum + c.comps, 0),
    // The five who did most; the totals count everyone.
    voidsBy: corrections.slice(0, 5),
    outlets: today.map((o) => ({
      id: o.outlet_id,
      name: o.outlet,
      open: openAt(o.outlet_id),
      covers: o.covers,
    })),
  }
}

type MyCheck = {
  id: string
  number: number
  place: string
  outlet_id: string
  covers: number
  status: 'open' | 'billed'
  opened_at: Date
  waiting: number
}

// The waiter's own open and billed checks, oldest first, with tickets the kitchen hasn't bumped.
export async function myTablesWork(
  db: Db,
  access: Access,
  hotel: WorkHotel,
  now: Date,
): Promise<MyTables | null> {
  if (!isOn(access, 'restaurant_pos') || !can(access, 'pos.order')) return null
  const rows = await rowsOf<MyCheck>(
    db,
    sql`select c.id, c.number, coalesce(case when t.name ~ '^[0-9]+$' then 'Table ' || t.name else t.name end,
                'Room ' || c.room_number, 'Check') as place,
          c.outlet_id, c.covers, c.status, c.opened_at,
          (select count(*)::int from pos_tickets k where k.check_id = c.id and k.kind = 'order'
            and k.bumped_at is null) as waiting
        from pos_checks c left join pos_tables t on t.id = c.table_id
        where c.organization_id = ${access.organizationId}::uuid
          and c.property_id = ${hotel.id}::uuid
          and c.server_member_id = ${access.memberId}::uuid
          and c.status in ('open', 'billed')
        order by c.opened_at`,
  )
  const cutoff = now.getTime() - OVER_MINUTES * 60_000
  return {
    open: rows.length,
    billed: rows.filter((r) => r.status === 'billed').length,
    ticketsWaiting: rows.reduce((sum, r) => sum + r.waiting, 0),
    over90: rows.filter((r) => r.status === 'open' && new Date(r.opened_at).getTime() < cutoff)
      .length,
    checks: rows.slice(0, 12).map((r) => ({
      id: r.id,
      number: r.number,
      place: r.place,
      outletId: r.outlet_id,
      covers: r.covers,
      status: r.status,
      openedAt: new Date(r.opened_at).toISOString(),
      ticketsWaiting: r.waiting,
    })),
  }
}
