// folios.get: a stay's folios (A, and B when added), the chosen folio's postings page (100 a page,
// business date then time; reversed pairs hidden unless asked), the totals over all postings, the
// room nights still to post and what's due at check-out, and what this reader may do. A hotel page:
// the stay names the hotel, checked against the member's hotels.
import {
  dueAtCheckOut,
  type FolioLetter,
  type FolioPage,
  type FolioStay,
  folioBalance,
  formatAccountNumber,
  type GetFolioInput,
  getFolioSchema,
  NAME_TO_COME,
  nightsBetween,
  routedLetter,
} from '@vento/shared'
import { and, asc, count, eq, sql } from 'drizzle-orm'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { folioPostings, folios } from '../db/schema/folios.ts'
import { guests, reservations, stays } from '../db/schema/reservations.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { folioRequest } from '../paystack/request-views.ts'
import { stayHotel } from '../reservations/assign/assign.ts'
import type { StoredTerms } from '../reservations/change/load.ts'
import { type BookingHotel, readBookingHotel } from '../reservations/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import { type FolioRow, type Reader, requireFolioRead } from './context.ts'
import { priceNights, totalOf, unpostedNights } from './room-nights.ts'
import { emptySummary, folioSummaries, onOpenShift, postingViews } from './views.ts'
import type { PostingRow } from './write.ts'

export async function stayView(
  db: Reader,
  stayId: string,
): Promise<
  FolioStay & {
    terms: StoredTerms
    propertyId: string
    guestId: string
    roomId: string | null
    source: string
    payLaterReason: string | null
  }
> {
  const [row] = await db
    .select({
      stay: stays,
      number: reservations.number,
      source: reservations.source,
      groupName: reservations.groupName,
      masterFolio: reservations.masterFolio,
      firstName: guests.firstName,
      lastName: guests.lastName,
      roomNumber: rooms.number,
      roomTypeName: roomTypes.name,
      accountNumber: corporateAccounts.number,
      accountName: corporateAccounts.name,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .leftJoin(corporateAccounts, eq(corporateAccounts.id, stays.billToAccountId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .innerJoin(roomTypes, eq(roomTypes.id, stays.roomTypeId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(eq(stays.id, stayId))
  if (!row) throw new Error('stay not found')
  const s = row.stay
  const [master] =
    row.groupName && row.masterFolio
      ? await db
          .select({ stayId: folios.stayId })
          .from(folios)
          .where(and(eq(folios.reservationId, s.reservationId), eq(folios.letter, 'M')))
      : []
  return {
    id: s.id,
    reservationId: s.reservationId,
    propertyId: s.propertyId,
    guestId: s.guestId,
    roomId: s.roomId,
    source: row.source,
    payLaterReason: s.payLaterReason,
    number: row.number,
    guestName: s.nameToCome ? NAME_TO_COME : `${row.firstName} ${row.lastName}`,
    roomNumber: row.roomNumber,
    roomTypeName: row.roomTypeName,
    arrival: s.arrival,
    departure: s.departure,
    nights: nightsBetween(s.arrival, s.departure),
    status: s.status,
    version: s.version,
    roomNightsFolio: routedLetter(s.routing, row.masterFolio && Boolean(master)),
    routing: s.routing,
    roomChargesAllowed: s.roomChargesAllowed,
    roomChargesReason: s.roomChargesReason,
    billTo:
      s.billToAccountId && row.accountName !== null && row.accountNumber !== null
        ? {
            accountId: s.billToAccountId,
            number: formatAccountNumber(row.accountNumber),
            name: row.accountName,
          }
        : null,
    checkedOut:
      s.status === 'checked_out' && s.checkedOutAt
        ? {
            at: s.checkedOutAt.toISOString(),
            byName: s.checkedOutByName ?? '',
            byMemberId: s.checkedOutByMemberId ?? s.checkedInByMemberId ?? '',
          }
        : null,
    group: row.groupName ? { name: row.groupName, masterStayId: master?.stayId ?? null } : null,
    terms: s.terms as StoredTerms,
  }
}

export const hotelView = (hotel: BookingHotel) => ({
  id: hotel.id,
  name: hotel.name,
  entityName: hotel.entityName,
  businessDate: hotel.businessDate,
  timeZone: hotel.timeZone,
  archived: hotel.archived,
})

// Nights not yet posted and their price, for a stay that can still be charged them.
export async function unpostedFor(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  stay: { id: string; status: string; departure: string; terms: StoredTerms },
) {
  if (stay.status !== 'checked_in' && stay.status !== 'confirmed')
    return { nights: [], total: '0.00' }
  const priced = await priceNights(
    db,
    access,
    hotel,
    stay.terms,
    await unpostedNights(db, stay.id, stay.departure),
  )
  return {
    nights: priced.map((p) => ({ date: p.night.date, gross: p.taxes.gross })),
    total: totalOf(priced),
  }
}

const visible = (showVoids: boolean) =>
  showVoids
    ? undefined
    : sql`${folioPostings.reversesId} is null and not exists (select 1 from folio_postings r where r.reverses_id = ${folioPostings.id})`

export async function getFolio(db: Reader, access: Access, raw: GetFolioInput): Promise<FolioPage> {
  requireFolioRead(access)
  const input = getFolioSchema.parse(raw)
  const where = await stayHotel(db, access, input.stayId)
  const hotel = await readBookingHotel(db, access, where.propertyId)
  const stay = await stayView(db, input.stayId)
  const all: FolioRow[] = await db
    .select()
    .from(folios)
    .where(and(eq(folios.stayId, stay.id), eq(folios.organizationId, access.organizationId)))
    .orderBy(asc(folios.letter))
  const masterRow = input.letter === 'M' ? all.find((row) => row.letter === 'M') : undefined
  if (masterRow) return masterPage(db, access, hotel, stay, masterRow, input)
  // The guest's own folios: a group's master folio on its first stay has a page of its own.
  const rows = all.filter((row) => row.letter !== 'M')
  const summaries = await folioSummaries(db, rows)
  const byLetter = new Map(rows.map((row) => [row.letter, row]))
  const list = (['A', 'B'] as const)
    .map((letter) => {
      const row = byLetter.get(letter)
      if (row) return summaries.get(row.id) ?? emptySummary(letter, stay.number)
      return letter === 'A' ? emptySummary('A', stay.number) : null
    })
    .filter((s): s is NonNullable<typeof s> => s !== null)
  const letter: FolioLetter = byLetter.has(input.letter) ? input.letter : 'A'
  const folio = byLetter.get(letter)
  let postingRows: PostingRow[] = []
  let total = 0
  let voids = 0
  if (folio) {
    const filter = and(eq(folioPostings.folioId, folio.id), visible(input.showVoids))
    const [page, [counted], [voided]] = await Promise.all([
      db
        .select()
        .from(folioPostings)
        .where(filter)
        .orderBy(
          asc(folioPostings.businessDate),
          asc(folioPostings.createdAt),
          asc(folioPostings.id),
        )
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      db.select({ n: count() }).from(folioPostings).where(filter),
      db
        .select({ n: count() })
        .from(folioPostings)
        .where(
          and(eq(folioPostings.folioId, folio.id), sql`${folioPostings.reversesId} is not null`),
        ),
    ])
    postingRows = page
    total = counted?.n ?? 0
    voids = voided?.n ?? 0
  }
  const other = rows.find((row) => row.letter !== letter)
  const letters = new Map(rows.map((row) => [row.id, row.letter]))
  const items = folio
    ? await postingViews(
        db,
        postingRows,
        {
          access,
          businessDate: hotel.businessDate,
          folio,
          otherOpen: other?.status === 'open',
          openShiftPayments: await onOpenShift(
            db,
            postingRows.map((row) => row.paymentId).filter((id): id is string => Boolean(id)),
          ),
        },
        letters,
      )
    : []
  // A group room's nights go to the master folio (brick 14): nothing of them is the guest's to pay.
  const unposted =
    stay.roomNightsFolio === 'M'
      ? { nights: [], total: '0.00' }
      : await unpostedFor(db, access, hotel, stay)
  // Due at check-out covers every folio of the stay.
  const balance = folioBalance(list.map((s) => ({ gross: s.balance })))
  const writable = !hotel.archived && (stay.status === 'checked_in' || stay.status === 'confirmed')
  const {
    terms: _terms,
    propertyId: _p,
    guestId: _g,
    roomId: _r,
    source: _s,
    payLaterReason: _l,
    ...stayOut
  } = stay
  return {
    hotel: hotelView(hotel),
    stay: stayOut,
    folios: list,
    letter,
    postings: { items, page: input.page, pageSize: input.pageSize, total },
    voids,
    unposted,
    dueAtCheckOut: dueAtCheckOut(balance, unposted.nights),
    can: {
      post: writable && can(access, 'folio.post'),
      take: writable && can(access, 'payment.take'),
      refund: !hotel.archived && can(access, 'refund'),
      checkOut: !hotel.archived && stay.status === 'checked_in' && can(access, 'stay.check_out'),
      reverseCheckOut:
        !hotel.archived &&
        stay.status === 'checked_out' &&
        can(access, 'stay.check_out_reverse') &&
        stay.checkedOut?.byMemberId !== access.memberId,
      forfeit:
        !hotel.archived &&
        (stay.status === 'cancelled' || stay.status === 'no_show') &&
        can(access, 'deposit.forfeit'),
      auditTrail: can(access, 'audit.view'),
    },
    postBlocked: hotel.archived
      ? 'This hotel was archived.'
      : stay.status === 'checked_out'
        ? `${stay.guestName} has checked out. The folio is settled.`
        : stay.status === 'cancelled' || stay.status === 'no_show'
          ? 'This booking has ended. Refund or forfeit its credit from Deposits held.'
          : null,
    paymentRequest: folio ? await folioRequest(db, folio.id, hotel.businessDate) : null,
  }
}

async function postingsPage(
  db: Reader,
  folio: FolioRow,
  input: { showVoids: boolean; page: number; pageSize: number },
) {
  const filter = and(eq(folioPostings.folioId, folio.id), visible(input.showVoids))
  const [page, [counted], [voided]] = await Promise.all([
    db
      .select()
      .from(folioPostings)
      .where(filter)
      .orderBy(asc(folioPostings.businessDate), asc(folioPostings.createdAt), asc(folioPostings.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    db.select({ n: count() }).from(folioPostings).where(filter),
    db
      .select({ n: count() })
      .from(folioPostings)
      .where(
        and(eq(folioPostings.folioId, folio.id), sql`${folioPostings.reversesId} is not null`),
      ),
  ])
  return { rows: page, total: counted?.n ?? 0, voids: voided?.n ?? 0 }
}

// A group's master folio (brick 14, decision 0038): the folio page about the group, not its first
// room's guest. Open for posting and payments while the folio is open, whoever has left.
async function masterPage(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  first: Awaited<ReturnType<typeof stayView>>,
  folio: FolioRow,
  input: { showVoids: boolean; page: number; pageSize: number },
): Promise<FolioPage> {
  const [group] = await db
    .select({
      name: reservations.groupName,
      arrival: reservations.arrival,
      departure: reservations.departure,
      status: reservations.status,
      rooms: sql<number>`(select count(*)::int from stays s where s.reservation_id = ${reservations.id} and s.status not in ('cancelled', 'no_show'))`,
    })
    .from(reservations)
    .where(eq(reservations.id, folio.reservationId))
  const summary =
    (await folioSummaries(db, [folio])).get(folio.id) ?? emptySummary('M', first.number)
  const posted = await postingsPage(db, folio, input)
  const items = await postingViews(
    db,
    posted.rows,
    {
      access,
      businessDate: hotel.businessDate,
      folio,
      otherOpen: false,
      openShiftPayments: await onOpenShift(
        db,
        posted.rows.map((row) => row.paymentId).filter((id): id is string => Boolean(id)),
      ),
    },
    new Map([[folio.id, folio.letter]]),
  )
  const open = folio.status === 'open'
  const writable = !hotel.archived && open
  const {
    terms: _terms,
    propertyId: _p,
    guestId: _g,
    roomId: _r,
    source: _s,
    payLaterReason: _l,
    ...stayOut
  } = first
  const arrival = group?.arrival ?? first.arrival
  const departure = group?.departure ?? first.departure
  return {
    hotel: hotelView(hotel),
    stay: {
      ...stayOut,
      guestName: group?.name ?? first.number,
      roomNumber: null,
      roomTypeName: `${group?.rooms ?? 0} rooms`,
      arrival,
      departure,
      nights: nightsBetween(arrival, departure),
      status:
        group?.status === 'cancelled' || group?.status === 'no_show'
          ? group.status
          : group?.status === 'checked_out'
            ? 'checked_out'
            : 'checked_in',
      roomNightsFolio: 'M',
      checkedOut: null,
      group: { name: group?.name ?? '', masterStayId: folio.stayId },
    },
    folios: [summary],
    letter: 'M',
    postings: { items, page: input.page, pageSize: input.pageSize, total: posted.total },
    voids: posted.voids,
    unposted: { nights: [], total: '0.00' },
    dueAtCheckOut: dueAtCheckOut(summary.balance, []),
    can: {
      post: writable && can(access, 'folio.post'),
      take: writable && can(access, 'payment.take'),
      refund: !hotel.archived && can(access, 'refund'),
      checkOut: false,
      reverseCheckOut: false,
      forfeit: false,
      auditTrail: can(access, 'audit.view'),
    },
    postBlocked: hotel.archived
      ? 'This hotel was archived.'
      : open
        ? null
        : 'The master folio is settled.',
    paymentRequest: await folioRequest(db, folio.id, hotel.businessDate),
  }
}

// A folio's summary after a change (folios.addB, folios.setPayer).
export async function folioSummaryOf(
  db: Reader,
  access: Access,
  stayId: string,
  letter: FolioLetter,
) {
  const page = await getFolio(db, access, { stayId, letter })
  const found = page.folios.find((f) => f.letter === letter)
  if (!found) throw new Error('folio not found')
  return found
}

export async function folioSummaryById(db: Reader, access: Access, folioId: string) {
  const [row] = await db
    .select({ stayId: folios.stayId, letter: folios.letter })
    .from(folios)
    .where(and(eq(folios.id, folioId), eq(folios.organizationId, access.organizationId)))
  if (!row) throw new Error('folio not found')
  return folioSummaryOf(db, access, row.stayId, row.letter)
}

// folios.watch: what changed on the stay's folios, as one string (see the contract).
export async function watchFolio(db: Reader, access: Access, input: { stayId: string }) {
  requireFolioRead(access)
  // In the caller's organization and hotels, else not found.
  await stayHotel(db, access, input.stayId)
  const [row] = await db
    .execute<{ stamp: string }>(sql`
      select concat_ws(':',
        (select s.version::text || s.status::text from stays s where s.id = ${input.stayId}::uuid),
        (select string_agg(f.status::text, ',' order by f.letter) from folios f where f.stay_id = ${input.stayId}::uuid),
        (select count(*) || '-' || coalesce(max(p.created_at)::text, '') from folio_postings p
          join folios f on f.id = p.folio_id where f.stay_id = ${input.stayId}::uuid),
        (select count(*) from payment_confirmations c join payments p on p.id = c.payment_id
          join folios f on f.id = p.folio_id where f.stay_id = ${input.stayId}::uuid),
        (select count(*) || '-' || count(m.unmatched_at) from payment_matches m join payments p on p.id = m.payment_id
          join folios f on f.id = p.folio_id where f.stay_id = ${input.stayId}::uuid)
      ) as stamp`)
    .then((r) => r.rows)
  return { stamp: row?.stamp ?? '' }
}
