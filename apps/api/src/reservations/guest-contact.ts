// Show on a reservation (D45): the booked guest's full phone and email. Every other answer masks
// them (NDPA 2023). Who may: the people who correct a guest's details (`reservation.manage`, as on
// the profile), at the reservation's hotel; another group's or another hotel's reservation answers
// "not found", like an unknown one. Each look is audited (who, which guest and booking, from which
// device; never the values) and never cached.
import { maskEmail, maskPhone } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { guests, reservations } from '../db/schema/reservations.ts'
import { takeReveal } from '../privacy/reveal-limit.ts'
import { type Access, can } from '../tenancy/access.ts'
import { readBookingHotel, requireReservationRead } from './context.ts'
import { noPermission, reservationNotFound } from './errors.ts'

export const SHOW_CONTACT_ONLY =
  "Only front desk, GMs and the owner can see a guest's full phone and email. Ask your GM."

export const canShowGuestContact = (access: Access): boolean => can(access, 'reservation.manage')

export async function reservationGuestContact(
  db: Database,
  access: Access,
  input: { id: string },
  resHeaders?: Headers,
): Promise<{ phone: string | null; email: string | null }> {
  requireReservationRead(access)
  if (!canShowGuestContact(access)) throw noPermission(SHOW_CONTACT_ONLY)
  // Counted after the permission check: a refused permission doesn't use up a try.
  await takeReveal(db, access)
  const [row] = await db
    .select({
      propertyId: reservations.propertyId,
      number: reservations.number,
      guestId: guests.id,
      phone: guests.phone,
      email: guests.email,
    })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .where(
      and(
        eq(reservations.id, input.id),
        eq(reservations.organizationId, access.organizationId),
        eq(guests.organizationId, access.organizationId),
      ),
    )
  if (!row) throw reservationNotFound()
  if (!access.allProperties && !access.propertyIds.includes(row.propertyId)) {
    throw reservationNotFound()
  }
  const hotel = await readBookingHotel(db, access, row.propertyId)
  await recordAudit(db, access, {
    action: 'guest.contact_viewed',
    entityType: 'reservation',
    entityId: input.id,
    propertyId: row.propertyId,
    businessDate: hotel.businessDate,
    after: {
      guestId: row.guestId,
      reservationNumber: row.number,
      fields: [...(row.phone ? ['phone'] : []), ...(row.email ? ['email'] : [])],
      // What the page already showed, so the trail says whose details without holding them.
      masked: {
        phone: row.phone ? maskPhone(row.phone) : null,
        email: row.email ? maskEmail(row.email) : null,
      },
    },
  })
  // Never kept by a browser, a proxy or the service worker.
  resHeaders?.set('cache-control', 'no-store')
  return { phone: row.phone, email: row.email }
}
