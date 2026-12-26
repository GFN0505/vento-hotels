// The same guest booking the same nights twice (owner, 26 Dec 2026): a reload or the Back button
// starts a new form with a new key, so the key alone can't catch it. Nothing is booked until the
// guest says they want another room.
import { normalizePhone, SITE_ALREADY_BOOKED, SITE_ALREADY_BOOKED_HERE } from '@vento/shared'
import { and, asc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm'
import { siteBookings } from '../db/schema/booking-site.ts'
import { guests, reservations } from '../db/schema/reservations.ts'
import type { Tx } from '../reservations/context.ts'
import { SiteProblem } from './errors.ts'

type Incoming = {
  phone?: string | undefined
  email?: string | undefined
  arrival: string
  departure: string
  another?: boolean | undefined
  mine?: string[] | undefined
}

export async function refuseTwin(
  tx: Tx,
  hotel: { organizationId: string; propertyId: string },
  input: Incoming,
): Promise<void> {
  const phone = input.phone ? normalizePhone(input.phone) : null
  const email = input.email?.trim().toLowerCase() || null
  // Two tabs sent at once queue here, so the second sees the first's booking. Always in the same
  // order, so two guests sharing a phone or an email can't lock each other out.
  const locks = [phone, email].filter((value) => value !== null).sort()
  for (const value of locks) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`site-guest:${hotel.propertyId}:${value}`}, 0))`,
    )
  }
  if (input.another || locks.length === 0) return
  const found = await tx
    .select({ number: reservations.number, manageToken: siteBookings.manageToken })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .leftJoin(siteBookings, eq(siteBookings.reservationId, reservations.id))
    .where(
      and(
        eq(reservations.organizationId, hotel.organizationId),
        eq(reservations.propertyId, hotel.propertyId),
        inArray(reservations.status, ['tentative', 'confirmed', 'checked_in']),
        lt(reservations.arrival, input.departure),
        gt(reservations.departure, input.arrival),
        or(
          phone ? or(eq(siteBookings.guestPhone, phone), eq(guests.phone, phone)) : undefined,
          email
            ? or(
                sql`lower(${siteBookings.guestEmail}) = ${email}`,
                sql`lower(${guests.email}) = ${email}`,
              )
            : undefined,
        ),
      ),
    )
    .orderBy(asc(reservations.bookedAt))
  if (found.length === 0) return
  // The number and link go only to the browser that made the booking (it holds the link already).
  // Anyone can type someone else's phone here, and must not be handed their stay.
  const own = found.find((row) => row.manageToken && input.mine?.includes(row.manageToken))
  if (!own?.manageToken) throw new SiteProblem(409, 'ALREADY_BOOKED', SITE_ALREADY_BOOKED)
  throw new SiteProblem(409, 'ALREADY_BOOKED', SITE_ALREADY_BOOKED_HERE(own.number), {
    booking: { number: own.number, manageToken: own.manageToken },
  })
}
