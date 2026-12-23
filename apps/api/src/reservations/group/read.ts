// The group page (design #32): the group's rooms with their guests or "Name to come", rooms and rates
// per type, and the master folio's figures. Read in the member's organization and hotels; another
// group's reservation is not found.
import {
  allowedActions,
  dec,
  FOLIO_READERS,
  formatAccountNumber,
  type GroupView,
  guestName,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { corporateAccounts } from '../../db/schema/corporate.ts'
import { folios } from '../../db/schema/folios.ts'
import { guests, stayNights, stays } from '../../db/schema/reservations.ts'
import { rooms, roomTypes } from '../../db/schema/rooms.ts'
import type { Reader } from '../../folios/context.ts'
import { folioSummaries } from '../../folios/views.ts'
import { maskedContact } from '../../guests/profiles/context.ts'
import { type Access, can } from '../../tenancy/access.ts'
import { loadForChange, reservationHotel, versionOf } from '../change/load.ts'
import { readBookingHotel, requireReservationRead } from '../context.ts'
import { notAGroup } from './errors.ts'

export const ENDED = new Set(['cancelled', 'no_show'])

// Settle master folio is offered once no room is confirmed or in house (spec "Settle master folio").
export function masterSettleBlocked(statuses: readonly string[]): string | null {
  const open = statuses.filter((s) => s === 'confirmed' || s === 'checked_in').length
  if (open === 0) return null
  return open === 1
    ? 'Settle when the last guest has left.'
    : `Settle when every guest has left. ${open} rooms are still booked or in house.`
}

export async function getGroup(
  db: Reader,
  access: Access,
  input: { reservationId: string },
): Promise<GroupView> {
  requireReservationRead(access)
  const propertyId = await reservationHotel(db, access, input.reservationId)
  const loaded = await loadForChange(db, access, input.reservationId)
  const r = loaded.reservation
  if (!r.groupName) throw notAGroup()
  const hotel = await readBookingHotel(db, access, propertyId)
  const ids = loaded.stays.map((s) => s.id)
  const [guestRows, roomRows, contact, account, masterRows, firstNights, codes] = await Promise.all(
    [
      db
        .select({ id: guests.id, firstName: guests.firstName, lastName: guests.lastName })
        .from(guests)
        .where(inArray(guests.id, [...new Set(loaded.stays.map((s) => s.guestId))])),
      db
        .select({ stayId: stays.id, number: rooms.number })
        .from(stays)
        .innerJoin(rooms, eq(rooms.id, stays.roomId))
        .where(inArray(stays.id, ids)),
      db
        .select({ phone: guests.phone, email: guests.email })
        .from(guests)
        .where(eq(guests.id, r.guestId)),
      r.corporateAccountId
        ? db
            .select({
              id: corporateAccounts.id,
              name: corporateAccounts.name,
              number: corporateAccounts.number,
            })
            .from(corporateAccounts)
            .where(
              and(
                eq(corporateAccounts.id, r.corporateAccountId),
                eq(corporateAccounts.organizationId, access.organizationId),
              ),
            )
        : Promise.resolve([]),
      db
        .select()
        .from(folios)
        .where(and(eq(folios.reservationId, r.id), eq(folios.letter, 'M'))),
      db
        .select({ stayId: stayNights.stayId, soldPrice: stayNights.soldPrice })
        .from(stayNights)
        .where(inArray(stayNights.stayId, ids))
        .orderBy(asc(stayNights.date)),
      db
        .select({ id: roomTypes.id, code: roomTypes.code })
        .from(roomTypes)
        .where(inArray(roomTypes.id, [...new Set(loaded.stays.map((s) => s.roomTypeId))])),
    ],
  )
  const codeOf = new Map(codes.map((row) => [row.id, row.code]))
  const names = new Map(guestRows.map((g) => [g.id, guestName(g)]))
  const roomOf = new Map(roomRows.map((row) => [row.stayId, row.number]))
  const rateOf = new Map<string, string>()
  for (const night of firstNights)
    if (!rateOf.has(night.stayId)) rateOf.set(night.stayId, night.soldPrice)
  const manage = can(access, 'reservation.manage')
  const readsFolios = FOLIO_READERS.some((p) => can(access, p))
  const roomsOut: GroupView['rooms'] = loaded.stays.map((stay) => {
    const allowed = allowedActions(stay.status, stay.arrival, hotel.businessDate)
    return {
      stayId: stay.id,
      version: stay.version,
      guest: stay.nameToCome ? null : { id: stay.guestId, name: names.get(stay.guestId) ?? '' },
      roomTypeId: stay.roomTypeId,
      roomTypeName: stay.roomTypeName,
      arrival: stay.arrival,
      departure: stay.departure,
      room: roomOf.get(stay.id) ?? null,
      status: stay.status,
      can: {
        name: manage && stay.status === 'confirmed' && !hotel.archived,
        cancel: manage && stay.status === 'confirmed' && allowed.cancel && !hotel.archived,
        noShow: manage && stay.status === 'confirmed' && allowed.noShow && !hotel.archived,
        folio: readsFolios,
      },
    }
  })
  const live = loaded.stays.filter((s) => !ENDED.has(s.status))
  const types = new Map<string, GroupView['types'][number]>()
  for (const stay of live) {
    const rate = rateOf.get(stay.id) ?? '0.00'
    const row = types.get(stay.roomTypeId) ?? {
      roomTypeId: stay.roomTypeId,
      name: stay.roomTypeName,
      code: codeOf.get(stay.roomTypeId) ?? '',
      rooms: 0,
      rate,
      perNight: '0.00',
    }
    row.rooms += 1
    row.perNight = toAmount(dec(row.perNight).plus(rate))
    types.set(stay.roomTypeId, row)
  }
  const masterRow = masterRows[0] ?? null
  const summary = masterRow ? (await folioSummaries(db, [masterRow])).get(masterRow.id) : undefined
  const blocked = masterSettleBlocked(loaded.stays.map((s) => s.status))
  const balance = summary?.balance ?? '0.00'
  const settled = masterRow?.status !== 'open'
  const [firstStay] = [...loaded.stays].sort((a, b) => a.id.localeCompare(b.id))
  const corporate = account[0] ?? null
  return {
    id: r.id,
    number: r.number,
    groupName: r.groupName,
    status: r.status,
    property: { id: hotel.id, name: hotel.name, businessDate: hotel.businessDate },
    arrival: r.arrival,
    departure: r.departure,
    contact: {
      name: guestName(loaded.guest),
      // Masked (D45): the lead's reservation page has Show.
      ...maskedContact(contact[0] ?? { phone: null, email: null }),
    },
    corporate: corporate
      ? { id: corporate.id, name: corporate.name, number: formatAccountNumber(corporate.number) }
      : null,
    bookedByName: r.bookedByName,
    notes: r.notes,
    version: versionOf(loaded),
    routing: firstStay?.routing ?? 'none',
    rooms: roomsOut,
    types: [...types.values()].sort((a, b) => a.name.localeCompare(b.name)),
    named: live.filter((s) => !s.nameToCome).length,
    live: live.length,
    quotedTotal: r.quotedTotal,
    depositDue:
      r.depositDue && r.depositDueAt
        ? { amount: r.depositDue, dueAt: r.depositDueAt.toISOString() }
        : null,
    master:
      r.masterFolio && masterRow && firstStay
        ? {
            folioId: masterRow.id,
            stayId: masterRow.stayId,
            number: masterRow.number,
            payerName: masterRow.payerName ?? r.groupName,
            status: masterRow.status,
            charged: summary?.charges ?? '0.00',
            received: summary?.payments ?? '0.00',
            balance,
            settle: {
              allowed: !settled && blocked === null && !dec(balance).isNegative(),
              blocked: settled
                ? null
                : (blocked ??
                  (dec(balance).isNegative() ? 'Refund the credit first, then settle.' : null)),
              cityLedger:
                !settled &&
                masterRow.corporateAccountId !== null &&
                dec(balance).greaterThan(0) &&
                can(access, 'city_ledger.settle'),
            },
          }
        : null,
    can: {
      manage: manage && !hotel.archived,
      folio: readsFolios,
      settle: can(access, 'stay.check_out'),
    },
  }
}
