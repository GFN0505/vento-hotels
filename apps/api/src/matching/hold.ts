// What matching holds while it writes: a folio payment holds its stay as every folio write does; a
// restaurant check's payment (Stage 3 brick 5) has no stay, so it holds just its hotel.
import { and, eq } from 'drizzle-orm'
import { payments } from '../db/schema/folios.ts'
import { posChecks } from '../db/schema/pos.ts'
import { holdStay, type Tx } from '../folios/context.ts'
import { liveOf } from '../folios/post.ts'
import { holdBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

export type HeldPayment = {
  businessDate: string
  live: boolean
  reservationNumber: string
  guestName: string
}

export async function holdPaymentContext(
  tx: Tx,
  access: Access,
  where: { stayId: string | null; propertyId: string; paymentId: string },
): Promise<HeldPayment> {
  if (where.stayId) {
    const money = await holdStay(tx, access, where.stayId)
    return {
      businessDate: money.hotel.businessDate,
      live: liveOf(money),
      reservationNumber: money.loaded.reservation.number,
      guestName: `${money.loaded.guest.firstName} ${money.loaded.guest.lastName}`,
    }
  }
  const hotel = await holdBookingHotel(tx, access, where.propertyId)
  const [check] = await tx
    .select({ number: posChecks.number })
    .from(posChecks)
    .innerJoin(payments, eq(payments.posCheckId, posChecks.id))
    .where(and(eq(payments.id, where.paymentId)))
  return {
    businessDate: hotel.businessDate,
    live: hotel.liveSince !== null,
    reservationNumber: `Check ${check?.number ?? ''}`.trim(),
    guestName: 'Restaurant check',
  }
}
