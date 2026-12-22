// The front desk's day for Home (spec: stage-5-role-homes-polish.md): the Arrivals, Departures and
// In house lists' own stays and rules, counted over every stay (never a page), with the money,
// cover and registration reads limited to the stays each count needs. Counts only; the lists hold
// the guests.
import { dec, FOLIO_READERS } from '@vento/shared'
import type { Database } from '../db/client.ts'
import { readBookingHotel, requireReservationRead } from '../reservations/context.ts'
import { listCovers } from '../reservations/cover/list.ts'
import { type Access, can } from '../tenancy/access.ts'
import { loadStays, moneyOf, outOfOrderRooms, registrationFlags } from './list.ts'
import { pastCheckOut } from './past-check-out.ts'

export async function frontDeskDay(
  db: Pick<Database, 'select' | 'execute'>,
  access: Access,
  propertyId: string,
  now: Date = new Date(),
) {
  requireReservationRead(access)
  const hotel = await readBookingHotel(db, access, propertyId)
  const bd = hotel.businessDate
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const [all, periods] = await Promise.all([
    loadStays(db, scope, bd),
    outOfOrderRooms(db, hotel.id, bd),
  ])
  const outOfOrder = new Set(periods.map((p) => p.roomId))
  const toCome = all.filter((s) => s.status === 'confirmed' && s.arrival === bd)
  const checkedInToday = all.filter(
    (s) => s.status === 'checked_in' && s.arrival === bd && s.checkedInBusinessDate === bd,
  )
  const departing = all.filter((s) => s.status === 'checked_in' && s.departure <= bd)
  const housed = all.filter((s) => s.status === 'checked_in' && s.departure >= bd)
  // A room whose in-house guest leaves today isn't ready for the next one yet.
  const leaving = new Map(
    all
      .filter((s) => s.status === 'checked_in' && s.departure === bd && s.roomId)
      .map((s) => [s.roomId as string, s.id]),
  )
  const ready = (s: (typeof all)[number]) =>
    s.roomId !== null &&
    !outOfOrder.has(s.roomId) &&
    !leaving.has(s.roomId) &&
    (s.roomStatus === 'clean' || s.roomStatus === 'inspected')
  const canFolio = FOLIO_READERS.some((permission) => can(access, permission))
  const [covers, money, flags] = await Promise.all([
    canFolio ? listCovers(db, access, hotel, toCome, now) : null,
    moneyOf(db, access, hotel, departing),
    registrationFlags(
      db,
      access,
      checkedInToday.map((s) => s.id),
    ),
  ])
  return {
    hotel,
    arrivals: {
      total: toCome.length + checkedInToday.length,
      checkedIn: checkedInToday.length,
      toCome: toCome.length,
    },
    departures: {
      total: departing.length + all.filter((s) => s.status === 'checked_out').length,
      checkedOut: all.filter((s) => s.status === 'checked_out').length,
      due: departing.length,
    },
    inHouse: {
      rooms: housed.length,
      guests: housed.reduce((sum, s) => sum + s.adults + s.children, 0),
    },
    roomsReady: toCome.filter(ready).length,
    unassigned: toCome.filter((s) => s.roomId === null).length,
    notReady: toCome.filter((s) => s.roomId !== null && !ready(s)).length,
    idToCapture: checkedInToday.filter((s) => flags.get(s.id)?.photoMissing).length,
    notCovered: covers
      ? toCome.filter((s) => {
          const cover = covers.get(s.id)
          return cover !== undefined && dec(cover.figures.notCovered).gt(0)
        }).length
      : 0,
    departuresWithBalance: departing.filter((s) => {
      const balance = money.get(s.id)?.balance
      return balance !== undefined && dec(balance).greaterThan(0)
    }).length,
    pastCheckOut: departing.filter((s) => pastCheckOut(s.departure, hotel, now)).length,
    outOfOrder: outOfOrder.size,
  }
}
