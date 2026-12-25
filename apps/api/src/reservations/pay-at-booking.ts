// Decision 0053: a desk booking on a plan whose deposit is due at booking (a non-refundable "Paid in
// full at booking", say) is made only with that deposit paid, in the booking's own transaction, on
// the taker's open shift. Cash and POS count; a typed transfer doesn't (nobody has seen the money),
// nor a Paystack request (it isn't paid yet). Short of it, nothing is booked and nothing is taken.
// A company with credit guarantees its bookings (no deposit), and channel, booking site and import
// bookings don't come through here.
import { ORPCError } from '@orpc/server'
import { dec, formatMoney } from '@vento/shared'
import { and, eq, inArray, ne } from 'drizzle-orm'
import { payments } from '../db/schema/folios.ts'
import { reservations, stays } from '../db/schema/reservations.ts'
import { holdStay, type Tx } from '../folios/context.ts'
import { noPermission, TAKE_ONLY } from '../folios/errors.ts'
import { takeInTx } from '../payments/take.ts'
import { type Access, can } from '../tenancy/access.ts'
import { termsOf } from './change/load.ts'

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export function paymentDueAtBooking(due: string, taken: string) {
  const short = dec(taken).isZero()
  return new ORPCError('BAD_REQUEST', {
    message: short
      ? `This rate is paid at booking. Take ${naira(due)} by cash or POS to book it, or pick another rate.`
      : `This rate is paid at booking: ${naira(due)} by cash or POS. ${naira(taken)} isn't enough, so nothing was booked or taken.`,
    data: { code: 'PAYMENT_DUE_AT_BOOKING', due },
  })
}

export async function payAtBooking(
  tx: Tx,
  access: Access,
  reservationId: string,
  payment: { lines: Parameters<typeof takeInTx>[4] } | undefined,
): Promise<void> {
  const [reservation] = await tx
    .select({ depositDue: reservations.depositDue, guarantee: reservations.guarantee })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, access.organizationId),
        eq(reservations.id, reservationId),
      ),
    )
  const rows = await tx
    .select()
    .from(stays)
    .where(
      and(eq(stays.organizationId, access.organizationId), eq(stays.reservationId, reservationId)),
    )
  const atBooking = rows.some((stay) => {
    const rule = termsOf({ ...stay, roomTypeName: '' }).deposit
    return rule.kind !== 'none' && rule.due.kind === 'at_booking'
  })
  const due = reservation?.depositDue
  if (!atBooking || !due || reservation.guarantee === 'company' || !rows[0]) {
    // Nothing due now: a payment sent anyway is the desk's to take on the reservation page.
    return
  }
  if (!payment) throw paymentDueAtBooking(due, '0')
  if (!can(access, 'payment.take')) throw noPermission(TAKE_ONLY)
  // A retry with the same key replays the booking; its payments were taken with it.
  const ids = payment.lines.map((line) => line.id)
  const already = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(inArray(payments.id, ids))
  if (already.length) return
  const money = await holdStay(tx, access, rows[0].id)
  const taken = await takeInTx(tx, access, money, 'A', payment.lines, {
    occurredAt: new Date(),
    deviceBusinessDate: money.hotel.businessDate,
  })
  const counted = taken.paymentIds.length
    ? await tx
        .select({ amountNgn: payments.amountNgn })
        .from(payments)
        .where(and(inArray(payments.id, taken.paymentIds), ne(payments.method, 'bank_transfer')))
    : []
  const paid = counted.reduce((sum, row) => sum.plus(row.amountNgn), dec('0'))
  if (paid.lessThan(due)) throw paymentDueAtBooking(due, paid.toFixed(2))
}
