// A guest's profile (spec: "Profile", "Stays"): details masked, VIP and the blacklist with its
// history, preferences, notes, the ID on file (masked) and the stays at the hotels the member may
// read with what was spent. A merged profile's link opens the one it was merged into.
import {
  type GuestProfile,
  type GuestStayRow,
  guestStaysInputSchema,
  ID_TYPE_LABELS,
  type IdType,
  type Page,
  pageOffset,
  toPage,
} from '@vento/shared'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../../audit/record.ts'
import type { Database } from '../../db/client.ts'
import { guestRegistrations } from '../../db/schema/front-desk.ts'
import { guestBlacklistEvents, guestNotes } from '../../db/schema/guest-profiles.ts'
import { guests } from '../../db/schema/reservations.ts'
import { takeReveal } from '../../privacy/reveal-limit.ts'
import { guestNotFound } from '../../reservations/errors.ts'
import { type Access, can } from '../../tenancy/access.ts'
import { activeGuestId, maskedContact, requireGuestEdit, requireGuestRead } from './context.ts'
import { HAPPENED, staysInScope } from './list.ts'

type Db = Pick<Database, 'select' | 'execute'>

// What a reservation counts for: its folios' charges once checked in or out, else its quote.
const totalOf = sql`case when r.status in ${HAPPENED} then coalesce((
    select sum(fp.gross) from folios f join folio_postings fp on fp.folio_id = f.id
    where f.reservation_id = r.id and fp.charge_code is not null), 0)
  else r.quoted_total end`

// The profiles merged into this one (their blacklist history stays on them).
async function mergedInto(db: Db, organizationId: string, id: string): Promise<string[]> {
  const rows = await db
    .select({ id: guests.id })
    .from(guests)
    .where(and(eq(guests.organizationId, organizationId), eq(guests.mergedIntoId, id)))
  return rows.map((row) => row.id)
}

export async function stayTotals(
  db: Db,
  access: Access,
  guestId: string,
): Promise<{ stays: number; spent: string; first: string | null }> {
  const result = await db.execute<{ stays: number; spent: string; first: string | null }>(sql`
    select count(*) filter (where r.status in ${HAPPENED})::int as stays,
      coalesce(sum(${totalOf}) filter (where r.status in ${HAPPENED}), 0)
        ::numeric(14,2)::text as spent,
      min(r.arrival) filter (where r.status in ${HAPPENED})::text as first
    from reservations r
    where r.organization_id = ${access.organizationId}::uuid and r.guest_id = ${guestId}::uuid
      and ${staysInScope(access, 'r')}`)
  const row = result.rows[0]
  return {
    stays: Number(row?.stays ?? 0),
    spent: row?.spent ?? '0.00',
    first: row?.first ?? null,
  }
}

// "Guest since": the earlier of the profile's creation and the first stay (fix brief D47: a guest
// brought over with past stays was "since" the day of the import).
export function guestSince(createdAt: Date, first: string | null): string {
  const created = createdAt.toISOString()
  if (!first) return created
  const stayed = `${first}T00:00:00.000Z`
  return stayed < created ? stayed : created
}

// The latest ID on a registration of this guest, masked: shown to people who see it at check-in.
async function idOnFile(db: Db, access: Access, guestId: string) {
  if (!can(access, 'stay.check_in') && !can(access, 'guest.id_view')) return null
  const [row] = await db
    .select({ type: guestRegistrations.idType, masked: guestRegistrations.idNumberMasked })
    .from(guestRegistrations)
    .where(
      and(
        eq(guestRegistrations.organizationId, access.organizationId),
        eq(guestRegistrations.guestId, guestId),
        sql`${guestRegistrations.idNumberMasked} is not null`,
      ),
    )
    .orderBy(desc(guestRegistrations.createdAt))
    .limit(1)
  if (!row?.type || !row.masked) return null
  return { type: ID_TYPE_LABELS[row.type as IdType], masked: row.masked }
}

export async function readProfile(
  db: Db,
  access: Access,
  id: string,
  mergedFromId: string | null = null,
): Promise<GuestProfile> {
  const [guest] = await db
    .select()
    .from(guests)
    .where(
      and(
        eq(guests.id, id),
        eq(guests.organizationId, access.organizationId),
        isNull(guests.archivedAt),
      ),
    )
  if (!guest) throw guestNotFound()
  const merged = await mergedInto(db, access.organizationId, id)
  // One after another: inside a transaction they share one connection.
  const history = await db
    .select()
    .from(guestBlacklistEvents)
    .where(
      and(
        eq(guestBlacklistEvents.organizationId, access.organizationId),
        inArray(guestBlacklistEvents.guestId, [id, ...merged]),
      ),
    )
    .orderBy(desc(guestBlacklistEvents.createdAt))
    .limit(20)
  const notes = await db
    .select()
    .from(guestNotes)
    .where(
      and(
        eq(guestNotes.organizationId, access.organizationId),
        eq(guestNotes.guestId, id),
        isNull(guestNotes.archivedAt),
      ),
    )
    .orderBy(desc(guestNotes.createdAt))
    .limit(100)
  const totals = await stayTotals(db, access, id)
  const idRow = await idOnFile(db, access, id)
  return {
    id: guest.id,
    mergedFromId,
    title: guest.title,
    firstName: guest.firstName,
    lastName: guest.lastName,
    ...maskedContact(guest),
    nationality: guest.nationality,
    since: guestSince(guest.createdAt, totals.first),
    vip: guest.vip,
    preferences: guest.preferences,
    blacklist:
      guest.blacklisted && guest.blacklistReason && guest.blacklistedAt
        ? { reason: guest.blacklistReason, at: guest.blacklistedAt.toISOString() }
        : null,
    blacklistHistory: history.map((e) => ({
      action: e.action,
      reason: e.reason,
      byName: e.byName,
      at: e.createdAt.toISOString(),
    })),
    idOnFile: idRow,
    notes: notes.map((n) => ({
      id: n.id,
      body: n.body,
      byName: n.byName,
      at: n.createdAt.toISOString(),
      mine: n.byMemberId === access.memberId,
    })),
    stays: totals.stays,
    spent: totals.spent,
    can: {
      edit: can(access, 'reservation.manage'),
      blacklist: can(access, 'guest.blacklist_merge'),
      merge: can(access, 'guest.blacklist_merge'),
      showContact: can(access, 'reservation.manage'),
    },
  }
}

export async function getProfile(
  db: Db,
  access: Access,
  input: { id: string },
): Promise<GuestProfile> {
  requireGuestRead(access)
  const found = await activeGuestId(db, access, input.id)
  return readProfile(db, access, found.id, found.mergedFromId)
}

// The guest's reservations at the hotels the member may read, newest first.
export async function guestStays(
  db: Db,
  access: Access,
  raw: z.input<typeof guestStaysInputSchema>,
): Promise<Page<GuestStayRow>> {
  requireGuestRead(access)
  const input = guestStaysInputSchema.parse(raw)
  const { id } = await activeGuestId(db, access, input.id)
  const where = sql`r.organization_id = ${access.organizationId}::uuid and r.guest_id = ${id}::uuid
    and ${staysInScope(access, 'r')}`
  const [rows, count] = await Promise.all([
    db.execute<{
      id: string
      number: string
      property_id: string
      hotel_name: string
      arrival: string
      departure: string
      status: GuestStayRow['status']
      room_types: string | null
      total: string
    }>(sql`select r.id, r.number, r.property_id, p.name as hotel_name, r.arrival::text as arrival,
        r.departure::text as departure, r.status,
        (select string_agg(distinct rt.name, ', ') from stays s
          join room_types rt on rt.id = s.room_type_id where s.reservation_id = r.id) as room_types,
        (${totalOf})::numeric(14,2)::text as total
      from reservations r join properties p on p.id = r.property_id
      where ${where}
      order by r.arrival desc, r.id desc
      limit ${input.pageSize} offset ${pageOffset(input)}`),
    db.execute<{ total: number }>(
      sql`select count(*)::int as total from reservations r where ${where}`,
    ),
  ])
  const items = rows.rows.map((r) => ({
    reservationId: r.id,
    number: r.number,
    propertyId: r.property_id,
    hotelName: r.hotel_name,
    arrival: r.arrival,
    departure: r.departure,
    roomTypes: r.room_types ?? '',
    status: r.status,
    total: r.total,
  }))
  return toPage(items, Number(count.rows[0]?.total ?? 0), input)
}

// The full phone and email, for people who correct a guest's details (Show on the profile).
// Show: the full phone and email, for people who correct details. Each look is audited (who and
// which guest, never the values: NDPA 2023).
export async function guestContact(
  db: Database,
  access: Access,
  input: { id: string },
  resHeaders?: Headers,
): Promise<{ phone: string | null; email: string | null }> {
  requireGuestEdit(access)
  // Counted after the permission check: a refused permission doesn't use up a try.
  await takeReveal(db, access)
  // Never kept by a browser, a proxy or the service worker.
  resHeaders?.set('cache-control', 'no-store')
  return db.transaction(async (tx) => {
    const found = await activeGuestId(tx, access, input.id)
    const [row] = await tx
      .select({ phone: guests.phone, email: guests.email })
      .from(guests)
      .where(and(eq(guests.id, found.id), eq(guests.organizationId, access.organizationId)))
    if (!row) throw guestNotFound()
    await recordAudit(tx, access, {
      action: 'guest.contact_viewed',
      entityType: 'guest',
      entityId: found.id,
    })
    return row
  })
}
