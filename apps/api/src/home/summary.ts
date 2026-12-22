// Home's figures, one read-only summary per role (spec: docs/specs/stage-1-home-figures.md). Every
// figure comes from the service whose screen it opens: the front desk lists, the room-type
// inventory Room & rate counts, the night audit's last close, the approvals inbox, the cashier's
// shift and the owner's report. Nothing new is stored; each part needs the permission its screen
// needs and is null without it.
import {
  dec,
  EXCEPTION_TYPES,
  type ExceptionGroup,
  exceptionLabel,
  type HomeDesk,
  type HomeExceptionType,
  type HomeGroup,
  type HomeHotel,
  monthStart,
  RESERVATION_READERS,
  toAmount,
} from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { dayOfClose, kpisOf, sumDays } from '../analytics/days.ts'
import { countWaiting } from '../approvals/service.ts'
import { myOpenShift } from '../cash/shifts/open.ts'
import type { Database } from '../db/client.ts'
import { guests, reservations } from '../db/schema/reservations.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { frontDeskCounts } from '../front-desk/list.ts'
import { canRead as canReadAudit } from '../night-audit/context.ts'
import { isStale } from '../night-audit/job.ts'
import { currentRun, lastCloseOf } from '../night-audit/read.ts'
import { buildOwnerReport, requireOwnerReport } from '../owner-report/read.ts'
import { type Close, closesIn } from '../reports/closes.ts'
import { type BookingHotel, readBookingHotel } from '../reservations/context.ts'
import { bookedFor, capacityOf, leftOn, roomsOn } from '../reservations/locks.ts'
import { type Access, can, propertyScope } from '../tenancy/access.ts'
import { openDiscrepancies, urgentWorkOrders } from './open-work.ts'

type Db = Pick<Database, 'select' | 'execute'>

const GROUP_BATCH = 4

// Arrivals, departures and in house as the front desk lists count them (the lists' own stays and
// rules, without their money reads), and tonight as the inventory counts it. Checks the hotel is
// within access before anything else is read.
async function dayOf(db: Db, access: Access, propertyId: string) {
  const counts = await frontDeskCounts(db, access, propertyId)
  const { hotel } = counts
  const tonight = await tonightOf(db, access, hotel.id, hotel.businessDate)
  return {
    booking: hotel,
    hotel: {
      id: hotel.id,
      name: hotel.name,
      businessDate: hotel.businessDate,
      timeZone: hotel.timeZone,
    },
    arrivals: {
      total: counts.toCome + counts.checkedInToday,
      checkedIn: counts.checkedInToday,
      toCome: counts.toCome,
    },
    departures: {
      total: counts.departures + counts.checkedOutToday,
      checkedOut: counts.checkedOutToday,
      due: counts.departures,
    },
    inHouse: { rooms: counts.inHouse, guests: counts.inHouseGuests },
    tonight,
  }
}

// Rooms sold, sellable and left on the business date, summed over the hotel's active room types:
// the same count as Room & rate's "rooms left".
async function tonightOf(db: Db, access: Access, propertyId: string, date: string) {
  const scope = { organizationId: access.organizationId, propertyId }
  const types = await db
    .select({ id: roomTypes.id })
    .from(roomTypes)
    .where(
      and(
        eq(roomTypes.organizationId, access.organizationId),
        eq(roomTypes.propertyId, propertyId),
        isNull(roomTypes.archivedAt),
      ),
    )
  const ids = types.map((type) => type.id)
  const [capacity, booked] = await Promise.all([
    capacityOf(db, scope, ids),
    bookedFor(db, scope, ids, date, date),
  ])
  let sold = 0
  let sellable = 0
  let left = 0
  for (const id of ids) {
    const cap = capacity.get(id)
    const n = booked.get(`${id}:${date}`) ?? 0
    sold += n
    sellable += roomsOn(cap, date)
    left += leftOn(cap, n, date).left
  }
  return { sold, sellable, left }
}

export async function homeDesk(
  db: Db,
  access: Access,
  input: { propertyId: string },
  now: Date = new Date(),
): Promise<HomeDesk> {
  const { booking: _, ...day } = await dayOf(db, access, input.propertyId)
  let shift: HomeDesk['shift'] = null
  if (can(access, 'cashier_shift.operate')) {
    const mine = await myOpenShift(db, access)
    shift = !mine
      ? { state: 'none' }
      : mine.propertyId === day.hotel.id
        ? { state: 'open', number: mine.number, drawerName: mine.drawerName }
        : { state: 'elsewhere', number: mine.number, hotelName: mine.hotelName }
  }
  const scope = { organizationId: access.organizationId, propertyId: day.hotel.id }
  const reads = RESERVATION_READERS.some((p) => can(access, p))
  const [overbooked, blacklistedBookings] = reads
    ? await Promise.all([overbookedAt(db, scope), blacklistedBookingsAt(db, scope)])
    : [null, null]
  return { ...day, asOf: now.toISOString(), shift, overbooked, blacklistedBookings }
}

export async function homeHotel(
  db: Database,
  access: Access,
  input: { propertyId: string },
  now: Date = new Date(),
): Promise<HomeHotel> {
  const { booking, ...day } = await dayOf(db, access, input.propertyId)
  const hotelId = day.hotel.id
  const scope = { organizationId: access.organizationId, propertyId: hotelId }
  const reads = RESERVATION_READERS.some((p) => can(access, p))
  const [nightAudit, approvals, exceptions, discrepanciesOpen, urgent, overbooked, blacklisted] =
    await Promise.all([
      canReadAudit(access) ? auditOf(db, hotelId, day.hotel.businessDate, now) : null,
      countWaiting(db, access, { propertyId: hotelId }).then((r) => r.waiting),
      can(access, 'leakage.view') ? exceptionCount(db, access, booking) : null,
      // Stage 2 brick 13: what housekeeping and maintenance hold open at the hotel.
      openDiscrepancies(db, access, scope),
      urgentWorkOrders(db, access, scope),
      // Stage 4 brick 5: OTA bookings the hotel had no room for, still to relocate or walk.
      reads ? overbookedAt(db, scope) : null,
      // Stage 4 brick 9: site, OTA and chat bookings of a blacklisted guest, still to come.
      reads ? blacklistedBookingsAt(db, scope) : null,
    ])
  return {
    ...day,
    asOf: now.toISOString(),
    nightAudit,
    approvals,
    exceptions,
    discrepanciesOpen,
    urgentWorkOrders: urgent,
    overbooked,
    blacklistedBookings: blacklisted,
  }
}

// Incoming bookings flagged when taken for a blacklisted guest: listed while confirmed and the
// guest is still blacklisted (lifting it, cancelling or checking in clears the line).
async function blacklistedBookingsAt(
  db: Db,
  scope: { organizationId: string; propertyId: string },
) {
  const rows = await db
    .select({
      reservationId: reservations.id,
      number: reservations.number,
      firstName: guests.firstName,
      lastName: guests.lastName,
      arrival: reservations.arrival,
      departure: reservations.departure,
      reason: guests.blacklistReason,
    })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .where(
      and(
        eq(reservations.organizationId, scope.organizationId),
        eq(reservations.propertyId, scope.propertyId),
        eq(reservations.blacklistedGuestBooked, true),
        eq(reservations.status, 'confirmed'),
        eq(guests.blacklisted, true),
      ),
    )
    .orderBy(reservations.arrival)
    .limit(20)
  return rows.map(({ firstName, lastName, reason, ...row }) => ({
    ...row,
    guestName: `${firstName} ${lastName}`,
    reason: reason ?? '',
  }))
}

async function overbookedAt(db: Db, scope: { organizationId: string; propertyId: string }) {
  return db
    .select({ reservationId: reservations.id, number: reservations.number })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, scope.organizationId),
        eq(reservations.propertyId, scope.propertyId),
        eq(reservations.overbooked, true),
        eq(reservations.status, 'confirmed'),
      ),
    )
    .orderBy(reservations.arrival)
    .limit(20)
}

async function auditOf(db: Db, propertyId: string, businessDate: string, now: Date) {
  const [lastClose, run] = await Promise.all([
    lastCloseOf(db, propertyId),
    currentRun(db, propertyId, businessDate),
  ])
  return {
    lastClose: lastClose
      ? {
          businessDate: lastClose.businessDate,
          closedAt: lastClose.closedAt,
          closedByName: lastClose.closedByName,
        }
      : null,
    running: run?.businessDate === businessDate && run.status === 'posting' && !isStale(run, now),
  }
}

async function exceptionCount(db: Db, access: Access, hotel: BookingHotel) {
  const report = await buildOwnerReport(db, access, hotel, undefined)
  return { date: report.state === 'closed' ? report.date : null, count: report.exceptions }
}

// The owner's group view: every live hotel in the person's access, each on its own last closed day:
// tonight's occupancy, the closed day's and month's rooms and revenue (the Manager's flash sums),
// and the exceptions added up by type in the report's order.
export async function homeGroup(
  db: Db,
  access: Access,
  now: Date = new Date(),
): Promise<HomeGroup> {
  requireOwnerReport(access)
  const hotels = await db
    .select({ id: properties.id })
    .from(properties)
    .where(and(propertyScope(access), isNull(properties.archivedAt)))
  // A few hotels at a time, so a large group doesn't take every pooled connection at once.
  const each = []
  for (let i = 0; i < hotels.length; i += GROUP_BATCH) {
    const batch = hotels.slice(i, i + GROUP_BATCH)
    each.push(...(await Promise.all(batch.map(({ id }) => hotelForGroup(db, access, id)))))
  }
  const reports = each.map((h) => h.report)
  const closed = reports.filter((r) => r.state === 'closed')
  const dates = new Set(closed.map((r) => r.date))
  const types = sumByType(closed.flatMap((r) => r.groups))
  const days = each.flatMap((h) => h.closes.filter((c) => c.businessDate === h.report.date))
  const months = each.flatMap((h) => h.closes)
  const froms = months.map((c) => monthStart(c.businessDate)).sort()
  return {
    asOf: now.toISOString(),
    tonight: {
      sold: each.reduce((sum, h) => sum + h.tonight.sold, 0),
      sellable: each.reduce((sum, h) => sum + h.tonight.sellable, 0),
    },
    lastDay: days.length > 0 ? closedOf(days) : null,
    month: months.length > 0 ? { ...closedOf(months), from: froms[0] ?? '' } : null,
    hotels: hotels.length,
    closed: closed.length,
    date: dates.size === 1 ? ([...dates][0] ?? null) : null,
    count: types.reduce((sum, t) => sum + t.count, 0),
    types,
  }
}

// One hotel for the group view: its owner's report on the last closed day (exceptions), that
// month's closes up to it, and tonight.
async function hotelForGroup(db: Db, access: Access, id: string) {
  const hotel = await readBookingHotel(db, access, id)
  const [report, tonight] = await Promise.all([
    buildOwnerReport(db, access, hotel, undefined),
    tonightOf(db, access, hotel.id, hotel.businessDate),
  ])
  const closes =
    report.state === 'closed' && report.date
      ? await closesIn(db, access.organizationId, hotel, monthStart(report.date), report.date)
      : []
  return { report, tonight, closes: closes.map((c) => ({ ...c, propertyId: hotel.id })) }
}

// Summed and divided as Analytics does (stage-6-analytics.md), so Home and Analytics never differ.
function closedOf(list: readonly (Close & { propertyId: string })[]) {
  const sum = sumDays(list.map((c) => dayOfClose(c.propertyId, c.businessDate, c.figures)))
  const k = kpisOf(sum)
  return {
    occupied: sum.occupied,
    available: sum.available,
    occupancyPercent: k.occupancy ?? '0.0',
    adr: k.adr ?? '0.00',
    revpar: k.revpar ?? '0.00',
    revenue: k.revenue,
  }
}

// Naira amounts only (a foreign amount would need its rate): a cash shortage counts negative.
export function sumByType(groups: readonly ExceptionGroup[]): HomeExceptionType[] {
  const out: HomeExceptionType[] = []
  for (const type of EXCEPTION_TYPES) {
    const items = groups.filter((g) => g.type === type).flatMap((g) => g.items)
    if (items.length === 0) continue
    const naira = items.filter((item) => item.amount !== null && item.currency === 'NGN')
    const total = naira.reduce(
      (sum, item) =>
        item.sign === 'short' ? sum.minus(item.amount ?? '0') : sum.plus(item.amount ?? '0'),
      dec('0'),
    )
    out.push({
      type,
      label: exceptionLabel(type, items.length),
      count: items.length,
      total: naira.length > 0 ? toAmount(total) : null,
    })
  }
  return out
}
