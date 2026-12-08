// Releasing unpaid site bookings (Stage 4 brick 2): every minute, with the Paystack checks, each
// booking whose 30-minute hold has passed unpaid gets one last Verify of its checkouts; still
// unpaid, it's cancelled through the desk's cancel service as the booking site, reason "Payment not
// completed", no penalty, every night released. A payment that lands after is still recorded (as
// credit, listed for the desk).
import { featuresOn, newId, SITE_RELEASE_REASON } from '@vento/shared'
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm'
import { siteBookings } from '../db/schema/booking-site.ts'
import { paymentRequests } from '../db/schema/paystack.ts'
import { logger } from '../observability/log.ts'
import { checkRequest } from '../paystack/checks.ts'
import type { PaystackDeps } from '../paystack/context.ts'
import { cancelReservation } from '../reservations/change/end.ts'
import { loadForChange, versionOf } from '../reservations/change/load.ts'
import { siteAccess } from './access.ts'
import { endHold, HoldNotDue, onSiteRelease } from './paid.ts'

// One last Verify of every checkout still open for the booking: true when one is paid now.
async function paidAtLastCheck(deps: PaystackDeps, reservationId: string): Promise<boolean> {
  const open = await deps.db
    .select({ id: paymentRequests.id })
    .from(paymentRequests)
    .where(
      and(
        eq(paymentRequests.reservationId, reservationId),
        inArray(paymentRequests.status, ['waiting', 'stopped']),
        sql`${paymentRequests.kind}::text = 'checkout'`,
      ),
    )
  let paid = false
  for (const { id } of open) {
    const outcome = await checkRequest(deps, id)
    if (outcome === 'recorded' || outcome === 'duplicate') paid = true
  }
  return paid
}

export async function releaseHold(
  deps: PaystackDeps,
  row: { organizationId: string; propertyId: string; reservationId: string },
  now = new Date(),
): Promise<'released' | 'paid' | 'ended' | 'not_due'> {
  if (await paidAtLastCheck(deps, row.reservationId)) return 'paid'
  const access = siteAccess(row.organizationId, row.propertyId, featuresOn(new Map(), true))
  const loaded = await loadForChange(deps.db, access, row.reservationId)
  if (loaded.reservation.status !== 'confirmed') {
    await deps.db.transaction(async (tx) => {
      await loadForChange(tx, access, row.reservationId, true)
      await endHold(tx, row.organizationId, row.reservationId)
    })
    return 'ended'
  }
  try {
    await cancelReservation(
      deps.db,
      access,
      {
        idempotencyKey: newId(),
        reservationId: row.reservationId,
        version: versionOf(loaded),
        reason: 'deposit_not_paid',
        reasonText: SITE_RELEASE_REASON,
      },
      { noPenalty: true, underLock: (tx, locked) => onSiteRelease(tx, locked, now) },
    )
    return 'released'
  } catch (error) {
    if (error instanceof HoldNotDue) return 'not_due'
    throw error
  }
}

// One pass of the job.
export async function releaseUnpaidHolds(deps: PaystackDeps, now = new Date()) {
  const due = await deps.db
    .select({
      organizationId: siteBookings.organizationId,
      propertyId: siteBookings.propertyId,
      reservationId: siteBookings.reservationId,
    })
    .from(siteBookings)
    .where(and(eq(siteBookings.paymentStatus, 'awaiting'), lte(siteBookings.paymentHoldUntil, now)))
    // Oldest holds first, so a backlog never starves one.
    .orderBy(asc(siteBookings.paymentHoldUntil))
    .limit(100)
  let released = 0
  for (const row of due) {
    try {
      if ((await releaseHold(deps, row, now)) === 'released') released++
    } catch (error) {
      logger.warn({ err: error, reservationId: row.reservationId }, 'Site hold not released yet')
    }
  }
  return { released }
}
