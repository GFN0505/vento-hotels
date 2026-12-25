// walkIn.returning (tester's P2-8): a returning guest picked on the walk-in page, as check-in has
// them. Their latest registration in the group, to fill in again (the ID number masked; it stays on
// the server and is reused by reference), and any stay of theirs in house or still to come, so the
// desk sees "already in house in 305" before booking them twice. Only this member's hotels' stays.
import type { ReturningGuest, returningGuestInputSchema, STAY_STATUSES } from '@vento/shared'
import { and, asc, eq, gte, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import type { Database } from '../db/client.ts'
import { reservations, stays } from '../db/schema/reservations.ts'
import { rooms } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { requireCheckIn } from '../reservations/check-in/check-in.ts'
import { previousRegistration } from '../reservations/check-in/prepare.ts'
import { loadBookingHotel, requireReservationManage } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

const OPEN: (typeof STAY_STATUSES)[number][] = ['confirmed', 'checked_in']

export async function returningGuest(
  db: Pick<Database, 'select' | 'execute'>,
  access: Access,
  input: z.infer<typeof returningGuestInputSchema>,
): Promise<ReturningGuest> {
  requireCheckIn(access)
  requireReservationManage(access)
  const hotel = await loadBookingHotel(db, access, input.propertyId)
  const visible = access.allProperties ? undefined : access.propertyIds
  const [previous, open] = await Promise.all([
    previousRegistration(db, access, input.guestId, hotel.businessDate),
    db
      .select({
        reservationNumber: reservations.number,
        status: stays.status,
        hotelName: properties.name,
        roomNumber: rooms.number,
        arrival: stays.arrival,
        departure: stays.departure,
      })
      .from(stays)
      .innerJoin(reservations, eq(reservations.id, stays.reservationId))
      .innerJoin(properties, eq(properties.id, stays.propertyId))
      .leftJoin(rooms, eq(rooms.id, stays.roomId))
      .where(
        and(
          eq(stays.organizationId, access.organizationId),
          eq(stays.guestId, input.guestId),
          inArray(stays.status, OPEN),
          gte(stays.departure, hotel.businessDate),
          visible
            ? inArray(
                stays.propertyId,
                visible.length ? visible : ['00000000-0000-0000-0000-000000000000'],
              )
            : undefined,
        ),
      )
      .orderBy(asc(stays.arrival))
      .limit(5),
  ])
  return {
    previous,
    stays: open.map((stay) => ({
      reservationNumber: stay.reservationNumber,
      state: stay.status === 'checked_in' ? 'in_house' : 'upcoming',
      hotelName: stay.hotelName,
      roomNumber: stay.roomNumber,
      arrival: stay.arrival,
      departure: stay.departure,
    })),
  }
}
