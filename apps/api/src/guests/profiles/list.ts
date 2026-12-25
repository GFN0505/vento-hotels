// The Guests list and Possible duplicates (spec: "List and search"). Group-wide: every active
// profile of the organization; contact details masked; the last stay and stays count only from the
// hotels the member may read. Sorted by last stay, newest first.
import {
  DUPLICATE_PAIRS_MAX,
  type DuplicatePair,
  type DuplicateReason,
  type GuestListRow,
  guestListInputSchema,
  type Page,
  pageOffset,
  toPage,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { Database } from '../../db/client.ts'
import { emailMatch, phoneMatch } from '../../privacy/phone-search.ts'
import { containsPattern } from '../../team/rules.ts'
import type { Access } from '../../tenancy/access.ts'
import { maskedContact, requireGuestRead } from './context.ts'

type Db = Pick<Database, 'execute'>

// Reservations a stay count, last stay or total may come from: the member's hotels.
export function staysInScope(access: Access, alias: string): SQL {
  const column = sql.raw(`${alias}.property_id`)
  if (access.allProperties) return sql`true`
  if (access.propertyIds.length === 0) return sql`false`
  return sql`${column} = any(${sql.param(access.propertyIds)}::uuid[])`
}

// Stays that happened (checked in, in house or left): a booking still to come isn't the last
// stay, nor counted (fix brief D47). The one rule for the list and the profile.
export const HAPPENED = sql.raw(`('checked_in', 'checked_out')`)

type RowData = {
  id: string
  title: string | null
  first_name: string
  last_name: string
  phone: string | null
  email: string | null
  nationality: string | null
  vip: boolean
  blacklisted: boolean
  stays: number
  hotel_name: string | null
  arrival: string | null
  departure: string | null
}

const toRow = (r: RowData): GuestListRow => ({
  id: r.id,
  title: r.title,
  firstName: r.first_name,
  lastName: r.last_name,
  ...maskedContact(r),
  nationality: r.nationality,
  vip: r.vip,
  blacklisted: r.blacklisted,
  lastStay:
    r.hotel_name && r.arrival && r.departure
      ? { hotelName: r.hotel_name, arrival: r.arrival, departure: r.departure }
      : null,
  stays: Number(r.stays),
})

// The row's columns for guests `g`, with its last stay (lateral `ls`) and count.
function rowSelect(access: Access): SQL {
  return sql`g.id, g.title, g.first_name, g.last_name, g.phone, g.email, g.nationality, g.vip,
    g.blacklisted, ls.hotel_name, ls.arrival::text as arrival, ls.departure::text as departure,
    (select count(*)::int from reservations c where c.organization_id = g.organization_id
      and c.guest_id = g.id and c.status in ${HAPPENED} and ${staysInScope(access, 'c')}) as stays`
}

function lastStayJoin(access: Access): SQL {
  return sql`left join lateral (
    select p.name as hotel_name, r.arrival, r.departure from reservations r
    join properties p on p.id = r.property_id
    where r.organization_id = g.organization_id and r.guest_id = g.id and r.status in ${HAPPENED}
      and ${staysInScope(access, 'r')}
    order by r.arrival desc, r.id desc limit 1) ls on true`
}

function searchWhere(q: string | undefined): SQL {
  const text = q?.trim().toLowerCase() ?? ''
  if (text.length === 0) return sql`true`
  const byText = sql`g.search like ${containsPattern(text)}`
  // A phone by its whole number or last 7+ digits, an email by the whole address, as guest search
  // does (privacy gaps).
  const byContact = phoneMatch(sql`g.phone`, text) ?? emailMatch(sql`g.email`, text)
  return byContact ? sql`(${byText} or ${byContact})` : byText
}

export async function listGuests(
  db: Db,
  access: Access,
  raw: z.input<typeof guestListInputSchema>,
): Promise<Page<GuestListRow>> {
  requireGuestRead(access)
  const input = guestListInputSchema.parse(raw)
  const filter =
    input.filter === 'vip'
      ? sql`g.vip`
      : input.filter === 'blacklisted'
        ? sql`g.blacklisted`
        : sql`true`
  const where = sql`g.organization_id = ${access.organizationId}::uuid and g.archived_at is null
    and ${filter} and ${searchWhere(input.q)}`
  const [rows, count] = await Promise.all([
    db.execute<RowData>(sql`select ${rowSelect(access)} from guests g ${lastStayJoin(access)}
      where ${where}
      order by ls.arrival desc nulls last, g.last_name, g.first_name, g.id
      limit ${input.pageSize} offset ${pageOffset(input)}`),
    db.execute<{ total: number }>(sql`select count(*)::int as total from guests g where ${where}`),
  ])
  return toPage(rows.rows.map(toRow), Number(count.rows[0]?.total ?? 0), input)
}

// Rows for given profiles, in the list's shape (active or not).
export async function guestRows(
  db: Db,
  access: Access,
  ids: readonly string[],
): Promise<Map<string, GuestListRow>> {
  if (ids.length === 0) return new Map()
  const rows = await db.execute<RowData>(sql`select ${rowSelect(access)}
    from guests g ${lastStayJoin(access)}
    where g.organization_id = ${access.organizationId}::uuid
      and g.id = any(${sql.param([...ids])}::uuid[])`)
  return new Map(rows.rows.map((r) => [r.id, toRow(r)]))
}

// Pairs of active profiles that may be one person: the same phone, the same email (any case), or
// the same full name, no nationality that differs (one not given doesn't) and no phone or email that differ. Up to 100, newest first.
export async function duplicatePairs(
  db: Db,
  access: Access,
): Promise<{ items: DuplicatePair[]; more: boolean }> {
  requireGuestRead(access)
  const pairs = await db.execute<{ a: string; b: string; reasons: DuplicateReason[] }>(sql`
    with active as (
      select id, phone, lower(email) as email, lower(first_name) as fn, lower(last_name) as ln,
        nationality
      from guests where organization_id = ${access.organizationId}::uuid and archived_at is null
    ),
    pairs as (
      select a.id as a, b.id as b, 'phone' as reason
        from active a join active b on a.phone = b.phone and a.id < b.id
      union all
      select a.id, b.id, 'email' from active a join active b on a.email = b.email and a.id < b.id
      union all
      select a.id, b.id, 'name' from active a join active b
        on a.fn = b.fn and a.ln = b.ln and (a.nationality is null or b.nationality is null or a.nationality = b.nationality)
        and a.id < b.id
        and (a.phone is null or b.phone is null or a.phone = b.phone)
        and (a.email is null or b.email is null or a.email = b.email)
    )
    select a, b, array_agg(distinct reason order by reason) as reasons from pairs
    group by a, b order by b desc, a desc limit ${DUPLICATE_PAIRS_MAX + 1}`)
  const found = pairs.rows.slice(0, DUPLICATE_PAIRS_MAX)
  const rows = await guestRows(
    db,
    access,
    found.flatMap((p) => [p.a, p.b]),
  )
  const order: DuplicateReason[] = ['phone', 'email', 'name']
  const items = found.flatMap((p) => {
    const a = rows.get(p.a)
    const b = rows.get(p.b)
    if (!a || !b) return []
    return [{ a, b, reasons: order.filter((r) => p.reasons.includes(r)) }]
  })
  return { items, more: pairs.rows.length > DUPLICATE_PAIRS_MAX }
}
