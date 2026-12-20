// What one hotel holds open for the people who run it (Home's "Needs you now" and the GM's
// supporting tiles): the last night audit, yesterday's exceptions from the owner's report, open room
// discrepancies, urgent work orders, and bookings to act on (an OTA sold a room the hotel doesn't
// have; a blacklisted guest booked). The same reads home.hotel makes, each null without its
// permission. The hotel's access was checked by hotelsInView.
import { type HomeWork, RESERVATION_READERS } from '@vento/shared'
import { canRead as canReadAudit } from '../../night-audit/context.ts'
import { readBookingHotel } from '../../reservations/context.ts'
import { type Access, can } from '../../tenancy/access.ts'
import { openDiscrepancies, urgentWorkOrders } from '../open-work.ts'
import { auditOf, blacklistedBookingsAt, exceptionCount, overbookedAt } from '../summary.ts'
import { canAny, type Db, type WorkHotel } from './gate.ts'

type HotelWatch = NonNullable<HomeWork['hotel']>

export async function hotelWatch(
  db: Db,
  access: Access,
  hotel: WorkHotel,
  now: Date,
): Promise<HotelWatch> {
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const reads = canAny(access, RESERVATION_READERS)
  const [nightAudit, exceptions, discrepanciesOpen, urgent, overbooked, blacklisted] =
    await Promise.all([
      canReadAudit(access) ? auditOf(db, hotel.id, hotel.businessDate, now) : null,
      can(access, 'leakage.view')
        ? readBookingHotel(db, access, hotel.id).then((booking) =>
            exceptionCount(db, access, booking),
          )
        : null,
      openDiscrepancies(db, access, scope),
      urgentWorkOrders(db, access, scope),
      reads ? overbookedAt(db, scope) : null,
      reads ? blacklistedBookingsAt(db, scope) : null,
    ])
  return {
    nightAudit,
    exceptions,
    discrepanciesOpen,
    urgentWorkOrders: urgent,
    overbooked,
    blacklistedBookings: blacklisted,
  }
}
