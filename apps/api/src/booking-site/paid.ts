// What a site booking's payment changes (Stage 4 brick 2), always under the reservation's lock
// (taken first by the caller: recordProviderPayment's holdStay, or the cancel service), then the
// site booking's row: paid clears the hold and tells the desk; money for a booking that's no longer
// on (released unpaid, or cancelled online) is kept as credit and listed for the desk to refund or
// rebook ("Needs action" in the bell), never refunded or refused automatically.
import { dec, SITE_CANCEL_REASON, toAmount } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { siteBookings } from '../db/schema/booking-site.ts'
import { paymentRequests } from '../db/schema/paystack.ts'
import { reservations } from '../db/schema/reservations.ts'
import type { Tx } from '../folios/context.ts'
import { queueMessages } from '../guest-messages/queue.ts'
import { notify } from '../notifications/notify.ts'
import type { Loaded } from '../reservations/change/load.ts'
import { endTransferHoldInTx, receivedOn } from '../transfer-holds/release.ts'
import { SITE_ACTOR } from './access.ts'

type Reader = Pick<Database, 'execute'>

// Received on the site for a booking, less anything refunded from it (naira).
export async function paidOnSite(db: Reader, reservationId: string): Promise<string> {
  const { rows } = await db.execute<{ paid: string }>(sql`
    select coalesce(sum(case when p.direction = 'in' then p.amount_ngn else -p.amount_ngn end), 0)::numeric(14,2)::text as paid
    from payments p
    where p.payment_request_id in (select id from payment_requests where reservation_id = ${reservationId}::uuid and kind::text = 'checkout')
       or p.original_payment_id in (select payment_id from payment_requests where reservation_id = ${reservationId}::uuid and kind::text = 'checkout' and payment_id is not null)`)
  return toAmount(rows[0]?.paid ?? '0')
}

async function lockBooking(tx: Tx, reservationId: string) {
  const [row] = await tx
    .select()
    .from(siteBookings)
    .where(eq(siteBookings.reservationId, reservationId))
    .for('update')
  return row ?? null
}

// The booking's waiting checkouts end (the server keeps checking them, so a late payment is still
// recorded).
export async function stopCheckouts(
  tx: Tx,
  organizationId: string,
  reservationId: string,
  why: string,
) {
  const stopped = await tx
    .update(paymentRequests)
    .set({ status: 'stopped', stoppedByName: SITE_ACTOR, stoppedAt: new Date() })
    .where(
      and(
        eq(paymentRequests.organizationId, organizationId),
        eq(paymentRequests.reservationId, reservationId),
        eq(paymentRequests.status, 'waiting'),
        sql`${paymentRequests.kind}::text = 'checkout'`,
      ),
    )
    .returning()
  for (const row of stopped) {
    await recordSystemAudit(
      tx,
      organizationId,
      {
        action: 'payment_request.stopped',
        entityType: 'payment_request',
        entityId: row.id,
        propertyId: row.propertyId,
        businessDate: row.businessDate,
        reason: why,
        after: { kind: row.kind, gross: row.gross, applied: row.applied },
      },
      SITE_ACTOR,
    )
  }
}

type Paid = {
  organizationId: string
  propertyId: string
  reservationId: string
  number: string
  guestName: string
  paymentId: string
  applied: string
}

export async function afterSitePayment(tx: Tx, paid: Paid): Promise<void> {
  const booking = await lockBooking(tx, paid.reservationId)
  if (!booking) return
  const [reservation] = await tx
    .select({ status: reservations.status, endReason: reservations.endReason })
    .from(reservations)
    .where(eq(reservations.id, paid.reservationId))
  const ended = reservation?.status === 'cancelled' || reservation?.status === 'no_show'
  const base = {
    reservationId: paid.reservationId,
    number: paid.number,
    guestName: paid.guestName,
    amount: paid.applied,
  }
  if (ended) {
    if (booking.paymentStatus === 'awaiting') {
      await tx
        .update(siteBookings)
        .set({ paymentStatus: 'released', updatedAt: new Date() })
        .where(eq(siteBookings.id, booking.id))
    }
    await notify(tx, {
      organizationId: paid.organizationId,
      propertyId: paid.propertyId,
      eventKey: paid.paymentId,
      subject: {
        kind: 'site_refund_due',
        ...base,
        why: reservation?.endReason === 'guest_request' ? 'cancelled' : 'released',
      },
    })
    return
  }
  if (booking.paymentStatus === 'awaiting') {
    await tx
      .update(siteBookings)
      .set({ paymentStatus: 'paid', updatedAt: new Date() })
      .where(eq(siteBookings.id, booking.id))
    // Stage 4 brick 3: the hold ended paid, so the guest's confirmation goes now (once).
    await queueMessages(tx, { reservationId: paid.reservationId, kind: 'confirmation' })
  }
  await notify(tx, {
    organizationId: paid.organizationId,
    propertyId: paid.propertyId,
    eventKey: paid.paymentId,
    subject: { kind: 'site_payment_received', ...base },
  })
}

// The guest cancelled online, at the charge they agreed (decision 0056; "0.00" is free): an unpaid
// hold ends with it; what was received above the charge, by any way of
// paying, stays as credit and is listed for the desk to refund through the refund path.
export async function onSiteCancel(tx: Tx, loaded: Loaded, charge = '0.00'): Promise<void> {
  const { reservation } = loaded
  // Decision 0055: a booking held for a transfer ends its hold with it.
  await endTransferHoldInTx(tx, reservation.id, SITE_CANCEL_REASON)
  const booking = await lockBooking(tx, reservation.id)
  if (booking?.releaseStatus === 'holding') {
    await tx
      .update(siteBookings)
      .set({ releaseStatus: 'ended', updatedAt: new Date() })
      .where(eq(siteBookings.id, booking.id))
  }
  if (booking?.paymentStatus === 'awaiting') {
    await tx
      .update(siteBookings)
      .set({ paymentStatus: 'released', updatedAt: new Date() })
      .where(eq(siteBookings.id, booking.id))
    await stopCheckouts(
      tx,
      reservation.organizationId,
      reservation.id,
      'Cancelled by the guest online',
    )
  }
  await tellRefund(tx, loaded, charge, 'cancelled')
}

async function tellRefund(tx: Tx, loaded: Loaded, charge: string, why: 'cancelled' | 'no_show') {
  const { reservation } = loaded
  const owed = dec(await receivedOn(tx, reservation.id)).minus(charge)
  if (owed.lessThanOrEqualTo(0)) return
  await notify(tx, {
    organizationId: reservation.organizationId,
    propertyId: reservation.propertyId,
    eventKey: `${why}:${reservation.id}`,
    subject: {
      kind: 'site_refund_due',
      reservationId: reservation.id,
      number: reservation.number,
      guestName: `${loaded.guest.firstName} ${loaded.guest.lastName}`.trim(),
      amount: toAmount(owed),
      why,
    },
  })
}

// A no-show who paid more than the hotel keeps: the rest is listed for the desk to refund, as when a
// guest cancels online.
export async function onSiteNoShow(tx: Tx, loaded: Loaded, charge: string): Promise<void> {
  const { reservation } = loaded
  if (!(await lockBooking(tx, reservation.id))) return
  await tellRefund(tx, loaded, charge, 'no_show')
}

export class HoldNotDue extends Error {}

// The hold ran out unpaid: under the lock, still awaiting and past its time, it's released and its
// checkouts stop; otherwise (paid meanwhile) the cancel is rolled back.
export async function onSiteRelease(tx: Tx, loaded: Loaded, now: Date): Promise<void> {
  const { reservation } = loaded
  const booking = await lockBooking(tx, reservation.id)
  if (
    booking?.paymentStatus !== 'awaiting' ||
    !booking.paymentHoldUntil ||
    booking.paymentHoldUntil.getTime() > now.getTime()
  ) {
    throw new HoldNotDue()
  }
  await tx
    .update(siteBookings)
    .set({ paymentStatus: 'released', updatedAt: now })
    .where(eq(siteBookings.id, booking.id))
  await stopCheckouts(tx, reservation.organizationId, reservation.id, 'Payment not completed')
}

// A hold that ended without a cancel (the booking was checked in or cancelled meanwhile): released.
export async function endHold(tx: Tx, organizationId: string, reservationId: string) {
  const booking = await lockBooking(tx, reservationId)
  if (booking?.paymentStatus !== 'awaiting') return
  await tx
    .update(siteBookings)
    .set({ paymentStatus: 'released', updatedAt: new Date() })
    .where(eq(siteBookings.id, booking.id))
  await stopCheckouts(tx, organizationId, reservationId, 'Payment not completed')
}
