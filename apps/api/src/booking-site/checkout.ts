// Paystack's checkout for a site booking (Stage 4 brick 2): the link Confirm returns, Try again's
// new transaction (same booking, while the hold lasts), the callback page's check, and the demo's
// stand-in for Paystack's page. Every recording goes through recordProviderPayment (Verify first).
import { featuresOn, SITE_PAYMENT_RULES } from '@vento/shared'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { siteBookings } from '../db/schema/booking-site.ts'
import { paymentProviderConnections, paymentRequests } from '../db/schema/paystack.ts'
import { stays } from '../db/schema/reservations.ts'
import { holdStay } from '../folios/context.ts'
import { logger } from '../observability/log.ts'
import { checkRequest } from '../paystack/checks.ts'
import type { PaystackDeps } from '../paystack/context.ts'
import { demoBody } from '../paystack/demo.ts'
import { processEvent, RetryLater, storeEvent } from '../paystack/events.ts'
import { askProvider } from '../paystack/requests.ts'
import { ProviderError } from '../providers/payments.ts'
import { siteAccess } from './access.ts'
import { SiteProblem } from './errors.ts'
import { stopCheckouts } from './paid.ts'
import { siteRequestInTx } from './pay.ts'

export const paystackDown = () =>
  new SiteProblem(503, 'PAYSTACK_DOWN', "Paystack isn't answering. Try again in a minute.")
export const tooSoon = () =>
  new SiteProblem(429, 'TRY_AGAIN_SOON', 'Paystack is opening your payment. Wait a few seconds.')
export const holdOver = () =>
  new SiteProblem(
    409,
    'HOLD_OVER',
    "This booking was released because payment wasn't completed. Book again.",
  )

type Where = {
  organizationId: string
  propertyId: string
  entityId: string
  liveSince: string | null
  reservationId: string
}

// The booking's latest checkout.
export async function latestCheckout(db: Pick<Database, 'select'>, reservationId: string) {
  const [row] = await db
    .select({ request: paymentRequests, provider: paymentProviderConnections.provider })
    .from(paymentRequests)
    .innerJoin(
      paymentProviderConnections,
      eq(paymentProviderConnections.id, paymentRequests.connectionId),
    )
    .where(
      and(
        eq(paymentRequests.reservationId, reservationId),
        sql`${paymentRequests.kind}::text = 'checkout'`,
      ),
    )
    .orderBy(desc(paymentRequests.createdAt))
    .limit(1)
  return row ?? null
}

// A new checkout, in its own transaction under the booking's locks (the hotel, the reservation,
// the folio, as a desk request): the waiting one, if any, stops (still checked for a late payment).
// Try again (`retry`) is refused while the booking's latest checkout is only seconds old, so a
// stuck button or a script can't open a stream of Paystack transactions.
async function freshCheckout(deps: PaystackDeps, where: Where, retry: boolean): Promise<string> {
  const access = siteAccess(where.organizationId, where.propertyId, featuresOn(new Map(), true))
  const [first] = await deps.db
    .select({ id: stays.id })
    .from(stays)
    .where(eq(stays.reservationId, where.reservationId))
    .orderBy(asc(stays.arrival), asc(stays.id))
    .limit(1)
  if (!first) throw holdOver()
  return deps.db.transaction(async (tx) => {
    const money = await holdStay(tx, access, first.id)
    const [booking] = await tx
      .select()
      .from(siteBookings)
      .where(eq(siteBookings.reservationId, where.reservationId))
      .for('update')
    if (
      money.loaded.reservation.status !== 'confirmed' ||
      booking?.paymentStatus !== 'awaiting' ||
      !booking.paymentHoldUntil ||
      booking.paymentHoldUntil.getTime() <= Date.now()
    ) {
      throw holdOver()
    }
    // Under the booking's lock, so two taps can't both pass.
    const latest = await latestCheckout(tx, where.reservationId)
    const gap = SITE_PAYMENT_RULES.retryGapSeconds * 1000
    if (retry && latest && Date.now() - latest.request.createdAt.getTime() < gap) throw tooSoon()
    await stopCheckouts(tx, where.organizationId, where.reservationId, 'Guest tried again')
    return siteRequestInTx(tx, where, where.reservationId, booking.paymentHoldUntil)
  })
}

// Paystack's link for the booking: the waiting checkout's, asked for now if Paystack hasn't made it
// yet; a new checkout when asked (Try again) or when the last one ended without a payment.
export async function checkoutUrlFor(
  deps: PaystackDeps,
  where: Where,
  fresh: boolean,
): Promise<string> {
  const latest = await latestCheckout(deps.db, where.reservationId)
  const reuse = !fresh && latest?.request.status === 'waiting'
  const requestId = reuse && latest ? latest.request.id : await freshCheckout(deps, where, fresh)
  if (!(reuse && latest?.request.checkoutUrl)) {
    try {
      await askProvider(deps, requestId)
    } catch {
      throw paystackDown()
    }
  }
  const [row] = await deps.db
    .select({ url: paymentRequests.checkoutUrl })
    .from(paymentRequests)
    .where(eq(paymentRequests.id, requestId))
  if (!row?.url) throw paystackDown()
  return row.url
}

// The callback page and its polling: Verify the waiting checkout now, at most every few seconds per
// checkout (the server's job and the webhook record it anyway).
export async function checkCheckout(deps: PaystackDeps, reservationId: string): Promise<void> {
  const latest = await latestCheckout(deps.db, reservationId)
  if (!latest || !['waiting', 'stopped', 'expired'].includes(latest.request.status)) return
  const last = latest.request.lastCheckAt?.getTime() ?? 0
  if (Date.now() - last < SITE_PAYMENT_RULES.checkEverySeconds * 1000) return
  try {
    await checkRequest(deps, latest.request.id)
  } catch (error) {
    // Paystack not answering: the page keeps waiting, and the job tries again.
    if (!(error instanceof ProviderError)) throw error
    logger.warn({ requestId: latest.request.id }, 'Site checkout check failed; tried again later')
  }
}

// Demo Paystack's page (local servers only): the guest "pays" what Paystack would charge, stored as
// the charge.success event Paystack would send and worked through the same path.
export async function demoPay(deps: PaystackDeps, reservationId: string): Promise<void> {
  const latest = await latestCheckout(deps.db, reservationId)
  if (!deps.payments.demoAllowed || latest?.provider !== 'demo') {
    throw new SiteProblem(404, 'NOT_DEMO', 'Demo Paystack is for local servers.')
  }
  const { request } = latest
  if (request.status === 'paid') return
  const [connection] = await deps.db
    .select()
    .from(paymentProviderConnections)
    .where(eq(paymentProviderConnections.id, request.connectionId))
  if (!connection) return
  const body = demoBody(
    {
      reference: request.reference,
      kind: 'card',
      organizationId: request.organizationId,
      id: request.id,
    },
    request.gross,
    `demo-${request.id}`,
  )
  const stored = await storeEvent(deps, connection, JSON.stringify(body))
  if (stored.processed) return
  try {
    await processEvent(deps, stored.id)
  } catch (error) {
    if (!(error instanceof RetryLater)) throw error
  }
}
