// frontDesk.list and frontDesk.hotels (spec: "Front desk lists (#30)"). One hotel, its business
// date: Arrivals (to come, then checked in today), Departures (checked in and leaving today, or
// overdue: brick 13c flags those still in after the hotel's check-out time) and In house (checked in over tonight or leaving today), with
// search, pills, counts and the Tonight figures the tape chart shows. A hotel has at most a few
// hundred such stays, so they're read in one query and paged here; the page is the shared shape.
import {
  addDays,
  type CoverSnapshot,
  dec,
  FOLIO_READERS,
  type FrontDeskHotel,
  type FrontDeskList,
  type FrontDeskListInput,
  type FrontDeskRow,
  frontDeskListInputSchema,
  isForeign,
  NAME_TO_COME,
  nightsBetween,
  nightTaxes,
  type Readiness,
  roomNightsLetter,
  shortGuestName,
  type Tonight,
  toAmount,
} from '@vento/shared'
import { and, eq, getTableColumns, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { folios, roomNightCharges } from '../db/schema/folios.ts'
import { guestRegistrations } from '../db/schema/front-desk.ts'
import { guests, reservations, stayNights, stays } from '../db/schema/reservations.ts'
import { roomOutOfOrder, rooms, roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import { rulesByNight } from '../finance/taxes.ts'
import { CHECK_IN_ONLY } from '../guests/registration/messages.ts'
import { faultsByRoom } from '../maintenance/faults.ts'
import { checkInProblem } from '../reservations/check-in/rules.ts'
import { type Reader, readBookingHotel, requireReservationRead } from '../reservations/context.ts'
import { type ListCover, listCovers } from '../reservations/cover/list.ts'
import { outOfOrderOn } from '../rooms/out-of-order/tonight.ts'
import { type Access, can, propertyScope } from '../tenancy/access.ts'
import { isArrivalToCome, isCheckedInToday } from './arrivals.ts'
import { elsewhereOf } from './elsewhere.ts'
import { pastCheckOut } from './past-check-out.ts'

type StayLine = Awaited<ReturnType<typeof loadStays>>[number]

export async function loadStays(
  db: Reader,
  scope: { organizationId: string; propertyId: string },
  businessDate: string,
) {
  const tomorrow = addDays(businessDate, 1)
  return db
    .select({
      id: stays.id,
      reservationId: stays.reservationId,
      number: reservations.number,
      source: reservations.source,
      reservationStatus: reservations.status,
      notes: reservations.notes,
      groupName: reservations.groupName,
      masterFolio: reservations.masterFolio,
      nameToCome: stays.nameToCome,
      status: stays.status,
      version: stays.version,
      guestId: stays.guestId,
      firstName: guests.firstName,
      lastName: guests.lastName,
      nationality: guests.nationality,
      blacklisted: guests.blacklisted,
      blacklistReason: guests.blacklistReason,
      roomTypeId: stays.roomTypeId,
      roomTypeName: roomTypes.name,
      roomId: stays.roomId,
      roomNumber: rooms.number,
      roomStatus: rooms.housekeepingStatus,
      roomStatusBy: rooms.housekeepingStatusByName,
      roomStatusAt: rooms.housekeepingStatusAt,
      arrival: stays.arrival,
      departure: stays.departure,
      adults: stays.adults,
      children: stays.children,
      terms: stays.terms,
      checkedInAt: stays.checkedInAt,
      checkedInByName: stays.checkedInByName,
      checkedInBusinessDate: stays.checkedInBusinessDate,
      cardPrintedAt: stays.cardPrintedAt,
      registrationUnfinishedAt: stays.registrationUnfinishedAt,
      checkedOutAt: stays.checkedOutAt,
      checkedOutByName: stays.checkedOutByName,
      payLaterReason: stays.payLaterReason,
      cover: stays.cover,
      ratePlanId: stays.ratePlanId,
      routing: stays.routing,
      billToAccountId: stays.billToAccountId,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .innerJoin(roomTypes, eq(roomTypes.id, stays.roomTypeId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(
      and(
        eq(stays.organizationId, scope.organizationId),
        eq(stays.propertyId, scope.propertyId),
        or(
          and(eq(stays.status, 'checked_in'), lte(stays.arrival, businessDate)),
          // Checked out today (brick 10): Departures' "Checked out today".
          and(eq(stays.status, 'checked_out'), eq(stays.checkedOutBusinessDate, businessDate)),
          // Still to come (any arrival on or before the business date, fix brief D6) and tomorrow's.
          and(eq(stays.status, 'confirmed'), lte(stays.arrival, tomorrow)),
        ),
      ),
    )
}

// Home's counts (spec: docs/specs/stage-1-home-figures.md): the same stays and rules as the lists'
// counts below, without the money, cover and registration reads the rows need.
export async function frontDeskCounts(db: Reader, access: Access, propertyId: string) {
  requireReservationRead(access)
  const hotel = await readBookingHotel(db, access, propertyId)
  const bd = hotel.businessDate
  const all = await loadStays(
    db,
    { organizationId: access.organizationId, propertyId: hotel.id },
    bd,
  )
  const housed = all.filter((s) => s.status === 'checked_in' && s.departure >= bd)
  return {
    hotel,
    toCome: all.filter((s) => isArrivalToCome(s, bd)).length,
    checkedInToday: all.filter((s) => isCheckedInToday(s, bd)).length,
    departures: all.filter((s) => s.status === 'checked_in' && s.departure <= bd).length,
    checkedOutToday: all.filter((s) => s.status === 'checked_out').length,
    inHouse: housed.length,
    inHouseGuests: housed.reduce((sum, s) => sum + s.adults + s.children, 0),
  }
}

// Rooms out of order on the business date: the one read every screen counts (fix brief D8).
export function outOfOrderRooms(
  db: Reader,
  scope: { organizationId: string; propertyId: string },
  businessDate: string,
) {
  return outOfOrderOn(db, scope, businessDate)
}

const READY_ORDER: Record<Readiness, number> = {
  inspected: 0,
  clean: 0,
  dirty: 1,
  due_out: 1,
  out_of_order: 1,
  none: 2,
}

export async function frontDeskList(
  db: Pick<Database, 'select' | 'execute'>,
  access: Access,
  input: FrontDeskListInput,
  now: Date = new Date(),
): Promise<FrontDeskList> {
  requireReservationRead(access)
  const ask = frontDeskListInputSchema.parse(input)
  const hotel = await readBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const bd = hotel.businessDate
  const day = ask.day === 'tomorrow' ? addDays(bd, 1) : bd
  const [all, periods, roomCount, faults] = await Promise.all([
    loadStays(db, scope, bd),
    outOfOrderRooms(db, scope, bd),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(rooms)
      .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
      .where(
        and(eq(rooms.propertyId, hotel.id), isNull(rooms.archivedAt), isNull(roomTypes.archivedAt)),
      ),
    faultsByRoom(db, scope),
  ])
  const outOfOrder = new Set(periods.map((p) => p.roomId))
  // Rooms whose in-house guest leaves today: free tonight, not ready yet.
  const leaving = new Map(
    all
      .filter((s) => s.status === 'checked_in' && s.departure === bd && s.roomId)
      .map((s) => [s.roomId as string, s]),
  )
  const money = await moneyOf(
    db,
    access,
    hotel,
    all.filter((s) => s.status !== 'confirmed' || s.arrival <= bd),
  )
  // Brick 13b: today's arrivals still to check in, as covered as the list can tell (batched), for
  // those who may read folios.
  const canFolio = FOLIO_READERS.some((permission) => can(access, permission))
  const covers = canFolio
    ? await listCovers(
        db,
        access,
        hotel,
        all.filter((s) => isArrivalToCome(s, bd)),
      )
    : new Map<string, ListCover>()
  const leadDocs = await registrationFlags(
    db,
    access,
    all.filter((s) => s.status === 'checked_in').map((s) => s.id),
  )

  const arriving = (s: StayLine) =>
    ask.day === 'today'
      ? isArrivalToCome(s, bd) || isCheckedInToday(s, bd)
      : s.status === 'confirmed' && s.arrival === day
  const inHouse = (s: StayLine) => s.status === 'checked_in' && s.departure >= bd
  const departing = (s: StayLine) => s.status === 'checked_in' && s.departure <= bd
  // Brick 13c: still in the room after the hotel's check-out time (its clock, the business date).
  const overdue = (s: StayLine) => departing(s) && pastCheckOut(s.departure, hotel, now)

  const canCheckIn = can(access, 'stay.check_in') && !hotel.archived
  const rowOf = (s: StayLine): FrontDeskRow => {
    let readiness: Readiness = 'none'
    let readinessText: string | null = null
    if (s.roomId && s.roomNumber) {
      const out = leaving.get(s.roomId)
      if (outOfOrder.has(s.roomId)) {
        readiness = 'out_of_order'
        readinessText = `${s.roomNumber} is out of order`
      } else if (out && out.id !== s.id && s.status === 'confirmed') {
        readiness = 'due_out'
        readinessText = `Due out · ${shortGuestName(out.firstName, out.lastName)}`
      } else {
        readiness = (s.roomStatus ?? 'dirty') as Readiness
      }
    }
    const nights = nightsBetween(s.arrival, s.departure)
    const flags = leadDocs.get(s.id)
    const problem =
      s.status === 'confirmed'
        ? checkInProblem(
            {
              status: s.status,
              arrival: s.arrival,
              checkedInAt: null,
              checkedInByName: null,
              nameToCome: s.nameToCome,
            },
            s.reservationStatus,
            { businessDate: bd, timeZone: hotel.timeZone },
          )
        : null
    return {
      stayId: s.id,
      reservationId: s.reservationId,
      number: s.number,
      source: s.source,
      status: s.status === 'checked_in' || s.status === 'checked_out' ? s.status : 'confirmed',
      version: s.version,
      guestId: s.guestId,
      // A group room not named yet never shows its group's contact (brick 14).
      guestName: s.nameToCome ? NAME_TO_COME : `${s.firstName} ${s.lastName}`,
      guestShort: s.nameToCome ? NAME_TO_COME : shortGuestName(s.firstName, s.lastName),
      blacklistReason: s.blacklisted && !s.nameToCome ? s.blacklistReason : null,
      group: s.groupName,
      nameToCome: s.nameToCome,
      nationality: s.nationality,
      foreign: isForeign(s.nationality),
      roomTypeId: s.roomTypeId,
      roomTypeName: s.roomTypeName,
      room:
        s.roomId && s.roomNumber
          ? {
              id: s.roomId,
              number: s.roomNumber,
              status: (s.roomStatus ?? 'dirty') as 'clean' | 'inspected' | 'dirty',
              statusBy: s.roomStatusBy,
              statusAt: s.roomStatusAt?.toISOString() ?? null,
              fault: faults.get(s.roomId) ?? null,
            }
          : null,
      readiness,
      readinessText,
      arrival: s.arrival,
      departure: s.departure,
      nights,
      adults: s.adults,
      children: s.children,
      notes: s.notes,
      planName: (s.terms as { planName: string }).planName,
      checkedIn:
        s.status === 'checked_in' && s.checkedInAt
          ? { at: s.checkedInAt.toISOString(), byName: s.checkedInByName ?? '' }
          : null,
      waitingForRoom:
        s.status === 'checked_in' && s.checkedInBusinessDate === bd && s.roomStatus === 'dirty',
      idPhotoMissing: s.status === 'checked_in' && Boolean(flags?.photoMissing),
      registrationUnfinished: s.status === 'checked_in' && s.registrationUnfinishedAt !== null,
      cardPrinted: s.cardPrintedAt !== null,
      night:
        s.status === 'checked_in'
          ? { n: Math.min(nights, nightsBetween(s.arrival, bd) + 1), of: nights }
          : null,
      checkInBlocked:
        s.status !== 'confirmed'
          ? null
          : !can(access, 'stay.check_in')
            ? CHECK_IN_ONLY
            : hotel.archived
              ? 'This hotel was archived.'
              : (problem?.message ?? null),
      balance: money.get(s.id)?.balance ?? null,
      company: money.get(s.id)?.company ?? null,
      cover: coverCell(s, covers),
      inHouseCover: inHouseCoverOf(s, money.get(s.id)?.paid ?? false),
      pastCheckOut: overdue(s),
      checkedOut:
        s.status === 'checked_out' && s.checkedOutAt
          ? { at: s.checkedOutAt.toISOString(), byName: s.checkedOutByName ?? '' }
          : null,
    }
  }

  const q = ask.search?.toLowerCase().trim()
  const matches = (row: FrontDeskRow) =>
    !q ||
    row.guestName.toLowerCase().includes(q) ||
    (row.group?.toLowerCase().includes(q) ?? false) ||
    row.number.toLowerCase().includes(q) ||
    (row.room?.number.toLowerCase() ?? '') === q ||
    (row.room?.number.toLowerCase().startsWith(q) ?? false)

  const arrivals = all.filter(arriving).map(rowOf)
  const toCome = arrivals.filter((row) => row.status === 'confirmed')
  const checkedToday = arrivals.filter((row) => row.status === 'checked_in')
  const notReady = (row: FrontDeskRow) => row.room !== null && READY_ORDER[row.readiness] === 1
  let rows: FrontDeskRow[]
  if (ask.tab === 'arrivals') {
    const pill = (row: FrontDeskRow) =>
      ask.pill === 'unassigned'
        ? row.room === null
        : ask.pill === 'not_ready'
          ? notReady(row)
          : true
    const sorted = [...toCome]
      .sort(
        (a, b) =>
          READY_ORDER[a.readiness] - READY_ORDER[b.readiness] ||
          a.guestName.localeCompare(b.guestName),
      )
      .concat(
        ask.pill === 'all'
          ? [...checkedToday].sort((a, b) =>
              (b.checkedIn?.at ?? '').localeCompare(a.checkedIn?.at ?? ''),
            )
          : [],
      )
    rows = sorted.filter(pill)
  } else if (ask.tab === 'departures') {
    rows = all.filter(departing).map(rowOf)
  } else {
    rows = all.filter(inHouse).map(rowOf)
    if (ask.pill === 'unfinished') rows = rows.filter((row) => row.registrationUnfinished)
  }
  if (ask.tab !== 'arrivals') {
    rows.sort((a, b) =>
      (a.room?.number ?? '').localeCompare(b.room?.number ?? '', 'en', { numeric: true }),
    )
  }
  if (ask.tab === 'departures' && ask.pill === 'all') {
    rows = rows.concat(
      all
        .filter((s) => s.status === 'checked_out')
        .map(rowOf)
        .sort((a, b) => (b.checkedOut?.at ?? '').localeCompare(a.checkedOut?.at ?? '')),
    )
  }
  const filtered = rows.filter(matches)
  // P2-11: a search looks in the other lists too (today's lists only; tomorrow has one).
  const elsewhere =
    q && ask.day === 'today'
      ? elsewhereOf(
          ask.tab,
          {
            arrivals,
            departures: all.filter((s) => departing(s) || s.status === 'checked_out').map(rowOf),
            in_house: all.filter(inHouse).map(rowOf),
          },
          matches,
        )
      : []
  const start = (ask.page - 1) * ask.pageSize
  const housed = all.filter(inHouse)
  return {
    items: filtered.slice(start, start + ask.pageSize),
    elsewhere,
    page: ask.page,
    pageSize: ask.pageSize,
    total: filtered.length,
    hotel: {
      id: hotel.id,
      name: hotel.name,
      businessDate: bd,
      timeZone: hotel.timeZone,
      checkInTime: hotel.checkInTime,
      checkOutTime: hotel.checkOutTime,
      archived: hotel.archived,
    },
    day,
    counts: {
      toCome: toCome.length,
      checkedInToday: checkedToday.length,
      departures: all.filter(departing).length,
      pastCheckOut: all.filter(overdue).length,
      checkedOutToday: all.filter((s) => s.status === 'checked_out').length,
      inHouse: housed.length,
      inHouseGuests: housed.reduce((sum, s) => sum + s.adults + s.children, 0),
      unassigned: toCome.filter((row) => row.room === null).length,
      notReady: toCome.filter(notReady).length,
      tomorrow: all.filter((s) => s.status === 'confirmed' && s.arrival === addDays(bd, 1)).length,
      unfinished: housed.filter((s) => s.registrationUnfinishedAt !== null).length,
    },
    tonight: tonightOf(all, outOfOrder, roomCount[0]?.n ?? 0, bd),
    can: {
      checkIn: canCheckIn,
      walkIn: canCheckIn && can(access, 'reservation.manage'),
      move: can(access, 'room.move') && !hotel.archived,
      manage: can(access, 'reservation.manage') && !hotel.archived,
      reverse: can(access, 'stay.check_in_reverse') && !hotel.archived,
      viewId: can(access, 'guest.id_view'),
      checkOut: can(access, 'stay.check_out') && !hotel.archived,
      folio: FOLIO_READERS.some((permission) => can(access, permission)),
      post: can(access, 'folio.post') && !hotel.archived,
    },
  }
}

// Each stay's folios summed, plus (in house) the room nights still to post at check-out: what's due
// at check-out until night audit exists. And whether anything was ever paid (a Pay later walk-in
// shows Not paid until then). Brick 12: a stay billed to an account whose company folio can settle
// to the city ledger shows the company's part apart ("₦4,500.00 + ₦390,000.00 to Acme"): Folio B
// and the room nights routed to it; `balance` is then the guest's part only.
type Money = { balance: string; paid: boolean; company: { amount: string; name: string } | null }

export async function moneyOf(
  db: Pick<Database, 'select'>,
  access: Access,
  hotel: Parameters<typeof rulesByNight>[2],
  list: readonly Pick<
    StayLine,
    'id' | 'status' | 'departure' | 'terms' | 'routing' | 'billToAccountId' | 'masterFolio'
  >[],
) {
  const out = new Map<string, Money>()
  if (list.length === 0) return out
  const stayIds = list.map((s) => s.id)
  const rows = await db
    .select({
      stayId: folios.stayId,
      letter: folios.letter,
      accountId: folios.corporateAccountId,
      balance: sql<string>`coalesce((select sum(p.gross) from folio_postings p where p.folio_id = ${folios}.id), 0)::numeric(14,2)::text`,
      paid: sql<boolean>`exists (select 1 from payments p where p.folio_id = ${folios}.id and p.direction = 'in')`,
    })
    .from(folios)
    .where(inArray(folios.stayId, stayIds))
  const parts = new Map(
    list.map((s) => [
      s.id,
      { a: dec('0'), b: dec('0'), paid: false, hasB: false, account: null as string | null },
    ]),
  )
  for (const row of rows) {
    const part = parts.get(row.stayId)
    // A group's master folio isn't its first room's guest's to pay (decision 0038).
    if (!part || row.letter === 'M') continue
    if (row.letter === 'B') {
      part.b = part.b.plus(row.balance)
      part.hasB = true
      part.account = row.accountId
    } else part.a = part.a.plus(row.balance)
    part.paid = part.paid || row.paid
  }
  const inHouse = list.filter((s) => s.status === 'checked_in')
  const nights = inHouse.length
    ? await db
        .select(getTableColumns(stayNights))
        .from(stayNights)
        .leftJoin(
          roomNightCharges,
          and(
            eq(roomNightCharges.stayNightId, stayNights.id),
            isNull(roomNightCharges.reversalPostingId),
          ),
        )
        .where(
          and(
            inArray(
              stayNights.stayId,
              inHouse.map((s) => s.id),
            ),
            isNull(roomNightCharges.id),
          ),
        )
    : []
  const rules = nights.length
    ? await rulesByNight(
        db,
        access,
        hotel,
        nights.map((n) => n.date),
      ).catch(() => null)
    : null
  for (const stay of inHouse) {
    const part = parts.get(stay.id)
    if (!part || !rules) continue
    // A group room's routed nights go to the master folio, not to its guest (brick 14).
    if (stay.masterFolio && stay.routing !== 'none') continue
    const terms = stay.terms as { pricesIncludeTaxes: boolean }
    const due = nights
      .filter((n) => n.stayId === stay.id && n.date < stay.departure)
      .reduce(
        (sum, n) =>
          sum.plus(nightTaxes(n, rules.get(n.date) ?? [], terms.pricesIncludeTaxes).gross),
        dec('0'),
      )
    // Room nights go to Folio B with routing, once it exists or will be made for the account.
    const toB =
      roomNightsLetter(stay.routing) === 'B' && (part.hasB || stay.billToAccountId !== null)
    if (toB) part.b = part.b.plus(due)
    else part.a = part.a.plus(due)
    if (!part.hasB && stay.billToAccountId && toB) part.account = stay.billToAccountId
  }
  const companies = await settleable(
    db,
    access,
    hotel.id,
    [...parts.values()].map((p) => p.account).filter((id): id is string => id !== null),
  )
  for (const stay of list) {
    const part = parts.get(stay.id)
    if (!part) continue
    const name = part.account ? companies.get(part.account) : undefined
    const company =
      stay.status === 'checked_in' && name && part.b.greaterThan(0)
        ? { amount: toAmount(part.b), name }
        : null
    const has =
      rows.some((r) => r.stayId === stay.id) || (stay.status === 'checked_in' && rules !== null)
    if (!has) continue
    out.set(stay.id, {
      balance: toAmount(company ? part.a : part.a.plus(part.b)),
      paid: part.paid,
      company,
    })
  }
  return out
}

// The accounts whose company folios can settle to the city ledger here: active, with credit, and
// the hotel's city ledger method on.
async function settleable(
  db: Pick<Database, 'select'>,
  access: Access,
  hotelId: string,
  accountIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (accountIds.length === 0) return out
  const settings = await methodSettings(db, hotelId)
  if (!settings.city_ledger.enabled) return out
  const rows = await db
    .select({
      id: corporateAccounts.id,
      name: corporateAccounts.name,
      limit: corporateAccounts.creditLimit,
      archivedAt: corporateAccounts.archivedAt,
    })
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.organizationId, access.organizationId),
        inArray(corporateAccounts.id, [...new Set(accountIds)]),
      ),
    )
  for (const row of rows) {
    if (!row.archivedAt && dec(row.limit).greaterThan(0)) out.set(row.id, row.name)
  }
  return out
}

// The Tonight strip (spec: "Tape chart and Tonight strip"): out of order first, then rooms with a
// confirmed stay arriving tonight, then rooms with a checked-in stay over tonight; the rest vacant;
// and confirmed stays over tonight with no room. Occupied + arriving + not in a room yet = the stays
// booked over tonight.
export function tonightOf(
  all: readonly Pick<StayLine, 'status' | 'arrival' | 'departure' | 'roomId'>[],
  outOfOrder: ReadonlySet<string>,
  roomCount: number,
  date: string,
): Tonight {
  const over = all.filter((s) => s.arrival <= date && date < s.departure)
  const arriving = new Set(
    over
      .filter((s) => s.status === 'confirmed' && s.roomId && !outOfOrder.has(s.roomId))
      .map((s) => s.roomId as string),
  )
  const occupied = new Set(
    over
      .filter(
        (s) =>
          s.status === 'checked_in' &&
          s.roomId &&
          !outOfOrder.has(s.roomId) &&
          !arriving.has(s.roomId),
      )
      .map((s) => s.roomId as string),
  )
  const unassigned = over.filter((s) => s.status === 'confirmed' && !s.roomId).length
  return {
    date,
    occupied: occupied.size,
    arriving: arriving.size,
    outOfOrder: outOfOrder.size,
    vacant: Math.max(0, roomCount - occupied.size - arriving.size - outOfOrder.size),
    unassigned,
  }
}

// Per checked-in stay: whether its lead guest's registration still needs the ID photo.
export async function registrationFlags(db: Reader, access: Access, stayIds: readonly string[]) {
  const map = new Map<string, { photoMissing: boolean }>()
  if (stayIds.length === 0) return map
  const rows = await db
    .select({
      stayId: guestRegistrations.stayId,
      required: guestRegistrations.idDocumentRequired,
      documentId: guestRegistrations.idDocumentId,
      createdAt: guestRegistrations.createdAt,
    })
    .from(guestRegistrations)
    .where(
      and(
        eq(guestRegistrations.organizationId, access.organizationId),
        eq(guestRegistrations.lead, true),
        inArray(guestRegistrations.stayId, [...stayIds]),
      ),
    )
  for (const row of rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    map.set(row.stayId, { photoMissing: row.required && row.documentId === null })
  }
  return map
}

// The Pick a hotel panel with All hotels: each hotel within access with today's arrivals (to come
// and checked in today) and in-house stays.
export async function frontDeskHotels(
  db: Pick<Database, 'select'>,
  access: Access,
): Promise<FrontDeskHotel[]> {
  requireReservationRead(access)
  const hotels = await db
    .select({
      id: properties.id,
      name: properties.name,
      businessDate: properties.businessDate,
      archivedAt: properties.archivedAt,
    })
    .from(properties)
    .where(propertyScope(access))
    .orderBy(properties.name)
  if (hotels.length === 0) return []
  const counts = await db
    .select({
      propertyId: stays.propertyId,
      arrivals: sql<number>`count(*) filter (where ${stays.arrival} = ${properties.businessDate} and (${stays.status} = 'confirmed' or ${stays.checkedInBusinessDate} = ${properties.businessDate}))::int`,
      inHouse: sql<number>`count(*) filter (where ${stays.status} = 'checked_in' and ${stays.departure} >= ${properties.businessDate})::int`,
    })
    .from(stays)
    .innerJoin(properties, eq(properties.id, stays.propertyId))
    .where(
      and(
        eq(stays.organizationId, access.organizationId),
        inArray(
          stays.propertyId,
          hotels.map((h) => h.id),
        ),
        inArray(stays.status, ['confirmed', 'checked_in']),
        lte(stays.arrival, properties.businessDate),
      ),
    )
    .groupBy(stays.propertyId)
  const byHotel = new Map(counts.map((row) => [row.propertyId, row]))
  return hotels.map((hotel) => ({
    id: hotel.id,
    name: hotel.name,
    businessDate: hotel.businessDate,
    arrivals: byHotel.get(hotel.id)?.arrivals ?? 0,
    inHouse: byHotel.get(hotel.id)?.inHouse ?? 0,
    archived: hotel.archivedAt !== null,
  }))
}

// "Covered", "Acme Energy", or "₦186,000.00 to cover" (Arrivals).
function coverCell(
  s: Pick<StayLine, 'id' | 'status' | 'billToAccountId'>,
  covers: ReadonlyMap<string, ListCover>,
): FrontDeskRow['cover'] {
  const cover = covers.get(s.id)
  if (s.status !== 'confirmed' || !cover) return null
  return { notCovered: cover.figures.notCovered, companyName: cover.companyName }
}

// In house: Pay later, or Not covered when a fallback let the stay through. A walk-in checked in
// with brick 10's reason-only Pay later and nothing paid since still reads Pay later.
function inHouseCoverOf(
  s: Pick<StayLine, 'status' | 'cover' | 'payLaterReason'>,
  paid: boolean,
): FrontDeskRow['inHouseCover'] {
  if (s.status !== 'checked_in') return null
  const cover = s.cover as CoverSnapshot | null
  if (cover?.payLater) return 'pay_later'
  if (cover && dec(cover.notCovered).greaterThan(0)) return 'not_covered'
  if (!cover && s.payLaterReason && !paid) return 'pay_later'
  return null
}
