// The Reservations list: a group page (one hotel, or every hotel the member sees), views Upcoming,
// Booked today and All, search by name, phone, email or number, and filters. Server-paginated.
import {
  defaultReservationSort,
  isForeign,
  type ListReservationsInput,
  type listReservationsSchema,
  type Page,
  pageOffset,
  type ReservationRow,
  type ReservationSort,
  toAmount,
  toPage,
} from '@vento/shared'
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  lte,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { z } from 'zod'
import type { Database } from '../db/client.ts'
import { guests, penalties, reservations, stays } from '../db/schema/reservations.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { emailMatch, phoneMatch } from '../privacy/phone-search.ts'
import { containsPattern } from '../team/rules.ts'
import { type Access, requireListableHotel, scopeToProperties } from '../tenancy/access.ts'
import { requireReservationRead } from './context.ts'
import { depositLeftSql, paidSql } from './paid.ts'

type Input = z.output<typeof listReservationsSchema>

// Digits, spaces, + and - only: a phone number or the end of a reservation number.
const NUMERIC = /^[\d\s+\-()]+$/

function searchFilter(q: string | undefined): SQL | undefined {
  const text = q?.trim().toLowerCase() ?? ''
  if (text.length < 2) return undefined
  if (NUMERIC.test(text)) {
    const digits = text.replace(/\D/g, '')
    // A phone by its whole number or last 7+ digits only (privacy gaps).
    return or(sql`${reservations.number} like ${`%${digits}`}`, phoneMatch(guests.phone, text))
  }
  if (text.length < 3) return undefined
  // A guest's email only as the whole address (privacy gaps).
  const byEmail = emailMatch(guests.email, text)
  if (byEmail) return byEmail
  return sql`(${guests.search} like ${containsPattern(text)} or lower(${reservations.number}) like ${containsPattern(text)} or lower(coalesce(${reservations.groupName}, '')) like ${containsPattern(text)})`
}

// The first stay's room type (one room per reservation in this brick's screens).
const roomTypeName = sql<string>`(select rt.name from ${stays} s join ${roomTypes} rt on rt.id = s.room_type_id where s.reservation_id = ${reservations}.id order by s.arrival limit 1)`

// Every order ends on the id, so pages never repeat or skip a booking.
const byGuest = [asc(guests.lastName), asc(guests.firstName), asc(reservations.id)]
const ORDERS: Record<ReservationSort, SQL[]> = {
  arrival: [asc(reservations.arrival), ...byGuest],
  arrival_desc: [desc(reservations.arrival), ...byGuest],
  booked_desc: [desc(reservations.bookedAt), desc(reservations.id)],
  booked: [asc(reservations.bookedAt), asc(reservations.id)],
}

export async function listReservations(
  db: Database,
  access: Access,
  input: Input | ListReservationsInput,
): Promise<Page<ReservationRow>> {
  requireReservationRead(access)
  const query = input as Input
  if (query.propertyId) await requireListableHotel(db, access, query.propertyId)
  const where = and(
    eq(reservations.organizationId, access.organizationId),
    scopeToProperties(access, reservations.propertyId),
    query.propertyId ? eq(reservations.propertyId, query.propertyId) : undefined,
    // Each hotel's own business date.
    query.view === 'upcoming'
      ? and(
          gt(reservations.departure, properties.businessDate),
          ne(reservations.status, 'cancelled'),
          ne(reservations.status, 'no_show'),
        )
      : query.view === 'booked_today'
        ? eq(reservations.bookedOnBusinessDate, properties.businessDate)
        : undefined,
    query.status ? eq(reservations.status, query.status) : undefined,
    query.source ? eq(reservations.source, query.source) : undefined,
    query.arrivalFrom ? gte(reservations.arrival, query.arrivalFrom) : undefined,
    query.arrivalTo ? lte(reservations.arrival, query.arrivalTo) : undefined,
    query.depositDue
      ? and(isNotNull(depositLeftSql), inArray(reservations.status, ['confirmed', 'tentative']))
      : undefined,
    query.roomTypeId
      ? sql`exists (select 1 from ${stays} s where s.reservation_id = ${reservations}.id and s.room_type_id = ${query.roomTypeId})`
      : undefined,
    searchFilter(query.q),
  )
  const order = ORDERS[query.sort ?? defaultReservationSort(query.view)]
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: reservations.id,
        number: reservations.number,
        propertyId: reservations.propertyId,
        propertyName: properties.name,
        firstName: guests.firstName,
        lastName: guests.lastName,
        nationality: guests.nationality,
        groupName: reservations.groupName,
        rooms: sql<number>`(select count(*)::int from ${stays} s where s.reservation_id = ${reservations}.id and s.status not in ('cancelled', 'no_show'))`,
        arrival: reservations.arrival,
        departure: reservations.departure,
        roomTypeName,
        source: reservations.source,
        status: reservations.status,
        depositDue: depositLeftSql,
        depositDueAt: reservations.depositDueAt,
        hadDeposit: sql<boolean>`${reservations.depositDue} is not null`,
        paid: paidSql,
        total: reservations.quotedTotal,
        bookedAt: reservations.bookedAt,
        timeZone: properties.timeZone,
        // Cancelled and no-show rows: what is to charge, and whether anything was waived.
        penaltyToCharge: sql<
          string | null
        >`(select sum(p.amount)::text from ${penalties} p where p.reservation_id = ${reservations}.id and p.status <> 'waived')`,
        penaltyWaived: sql<boolean>`exists (select 1 from ${penalties} p where p.reservation_id = ${reservations}.id and p.status = 'waived')`,
      })
      .from(reservations)
      .innerJoin(guests, eq(guests.id, reservations.guestId))
      .innerJoin(properties, eq(properties.id, reservations.propertyId))
      .where(where)
      .orderBy(...order)
      .limit(query.pageSize)
      .offset(pageOffset(query)),
    db
      .select({ value: count() })
      .from(reservations)
      .innerJoin(guests, eq(guests.id, reservations.guestId))
      .innerJoin(properties, eq(properties.id, reservations.propertyId))
      .where(where),
  ])
  const items = rows.map((row) => ({
    id: row.id,
    number: row.number,
    propertyId: row.propertyId,
    propertyName: row.propertyName,
    // A group shows as the group (brick 14): its name and how many rooms.
    guestName: row.groupName ?? `${row.firstName} ${row.lastName}`,
    foreign: isForeign(row.nationality),
    arrival: row.arrival,
    departure: row.departure,
    roomTypeName: row.groupName
      ? `${row.rooms} rooms`
      : row.rooms > 1
        ? `${row.rooms} rooms · ${row.roomTypeName ?? ''}`
        : (row.roomTypeName ?? ''),
    source: row.source,
    status: row.status,
    depositDue:
      row.depositDue && row.depositDueAt
        ? { amount: row.depositDue, dueAt: row.depositDueAt.toISOString() }
        : null,
    depositPaid: row.hadDeposit && !row.depositDue,
    paid: toAmount(row.paid),
    total: row.total,
    penalty:
      row.status === 'cancelled' || row.status === 'no_show'
        ? row.penaltyToCharge
          ? { amount: toAmount(row.penaltyToCharge), waived: false }
          : row.penaltyWaived
            ? { amount: '0.00', waived: true }
            : null
        : null,
    bookedAt: row.bookedAt.toISOString(),
    timeZone: row.timeZone,
  }))
  return toPage(items, total?.value ?? 0, query)
}
