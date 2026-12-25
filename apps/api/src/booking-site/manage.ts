// Manage booking: the private link's token reads its one reservation and nothing else, and allows
// Cancel only while the plan's policy charges nothing. Cancel goes through the desk's cancel service
// (every night released, audited), as the booking site, with the reason "Cancelled by the guest
// online".
import {
  allowedActions,
  bookingSitePath,
  clockAt,
  dec,
  formatNaira,
  MANAGE_TOKEN,
  newId,
  nightsBetween,
  SITE_CANCEL_REASON,
  type SiteBooking,
  type SiteConfirmed,
  toAmount,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { bookingSites, siteBookings } from '../db/schema/booking-site.ts'
import { properties } from '../db/schema/tenancy.ts'
import { cancelReservation } from '../reservations/change/end.ts'
import { type Loaded, loadForChange, termsOf, versionOf } from '../reservations/change/load.ts'
import { loadFeatures } from '../tenancy/access.ts'
import { guestSaidPaid, holdOf, transferViewOf } from '../transfer-holds/guest.ts'
import { siteAccess, siteHotelView } from './access.ts'
import { checkCheckout, checkoutUrlFor, demoPay, holdOver, latestCheckout } from './checkout.ts'
import type { SiteDeps } from './confirm.ts'
import { bookingNotFound, SiteProblem } from './errors.ts'
import { onSiteCancel, paidOnSite } from './paid.ts'
import { cancellationWords } from './rooms.ts'

type Reader = Pick<Database, 'select'>

async function findBooking(db: Reader, where: { reservationId: string } | { token: string }) {
  if ('token' in where && !MANAGE_TOKEN.test(where.token)) return null
  const [row] = await db
    .select({ booking: siteBookings, site: bookingSites, hotel: properties })
    .from(siteBookings)
    .innerJoin(
      properties,
      and(
        eq(properties.organizationId, siteBookings.organizationId),
        eq(properties.id, siteBookings.propertyId),
      ),
    )
    .innerJoin(
      bookingSites,
      and(
        eq(bookingSites.organizationId, siteBookings.organizationId),
        eq(bookingSites.propertyId, siteBookings.propertyId),
      ),
    )
    .where(
      'token' in where
        ? eq(siteBookings.manageToken, where.token)
        : eq(siteBookings.reservationId, where.reservationId),
    )
    .limit(1)
  return row ?? null
}

type Found = NonNullable<Awaited<ReturnType<typeof findBooking>>>

// Free to cancel now: a confirmed booking not yet due, every stay's plan free until its deadline.
function freeToCancel(loaded: Loaded, hotel: Found['hotel'], now: Date): boolean {
  const { reservation } = loaded
  if (!allowedActions(reservation.status, reservation.arrival, hotel.businessDate).cancel) {
    return false
  }
  return loaded.stays.every((stay) => {
    if (stay.status !== 'confirmed') return true
    const policy = termsOf(stay).cancellation
    if (policy.kind === 'non_refundable') return false
    return stay.cancellationDeadline !== null && stay.cancellationDeadline.getTime() > now.getTime()
  })
}

type Options = { allFeatures?: boolean }

async function load(db: Database, found: Found, options: Options) {
  const features = await loadFeatures(
    db,
    found.booking.organizationId,
    options.allFeatures ?? false,
  )
  const access = siteAccess(found.booking.organizationId, found.hotel.id, features)
  const loaded = await loadForChange(db, access, found.booking.reservationId)
  return { access, loaded }
}

type Db = Pick<Database, 'select' | 'execute'>

// What the site asked to pay and where it stands (Stage 4 brick 2), or null: pay at the hotel.
async function paymentView(db: Db, found: Found, total: string): Promise<SiteBooking['payment']> {
  const { booking } = found
  if (!booking.paymentStatus || !booking.payNow || !booking.payKind || !booking.paymentHoldUntil) {
    return null
  }
  const [latest, paid] = await Promise.all([
    latestCheckout(db, booking.reservationId),
    paidOnSite(db, booking.reservationId),
  ])
  const request = latest?.request
  const ended = request && ['failed', 'stopped', 'expired'].includes(request.status)
  // Paid shows only when money arrived; a released hold stays released (cancelled, or ended at
  // check-in), never "paid".
  const status =
    booking.paymentStatus === 'awaiting' && dec(paid).greaterThan(0)
      ? 'paid'
      : booking.paymentStatus
  return {
    kind: booking.payKind === 'full' ? 'full' : 'deposit',
    status,
    now: booking.payNow,
    nowText: formatNaira(booking.payNow),
    chargeText: formatNaira(request?.gross ?? booking.payNow),
    feeText: formatNaira(request?.guestFee ?? '0.00'),
    laterText: formatNaira(toAmount(dec(total).minus(booking.payNow))),
    paidText: formatNaira(paid),
    holdUntil: booking.paymentHoldUntil.toISOString(),
    holdUntilText: clockAt(booking.paymentHoldUntil.toISOString(), found.hotel.timeZone),
    checkout: request?.status === 'waiting' ? 'waiting' : ended ? 'failed' : null,
    demo: latest?.provider === 'demo',
    bookAgain: found.site.on ? bookingSitePath(found.site.slug) : null,
  }
}

async function view(db: Db, found: Found, loaded: Loaded, now = new Date()): Promise<SiteBooking> {
  const { reservation } = loaded
  const first = loaded.stays[0]
  const terms = first ? termsOf(first) : null
  const total = toAmount(loaded.stays.reduce((sum, stay) => sum.plus(stay.quotedTotal), dec('0')))
  const hotel = siteHotelView({ site: found.site, hotel: found.hotel })
  const policy = terms?.cancellation
  const hold = await holdOf(db, reservation.id)
  const firstName = found.booking.guestFirstName || loaded.guest.firstName
  return {
    number: reservation.number,
    manageToken: found.booking.manageToken,
    status: reservation.status,
    firstName,
    hotel: {
      name: hotel.name,
      address: hotel.address,
      phone: hotel.phone,
      whatsapp: hotel.whatsapp,
      checkInTime: hotel.checkInTime,
    },
    arrival: reservation.arrival,
    departure: reservation.departure,
    nights: nightsBetween(reservation.arrival, reservation.departure),
    rooms: loaded.stays.length,
    adults: first?.adults ?? 1,
    children: first?.children ?? 0,
    roomTypeName: first?.roomTypeName ?? '',
    planName: terms?.planName ?? '',
    total,
    totalText: formatNaira(total),
    cancellation: policy
      ? cancellationWords(policy, reservation.arrival, found.hotel, new Date(reservation.bookedAt))
          .words
      : '',
    canCancel: freeToCancel(loaded, found.hotel, now),
    payment: await paymentView(db, found, total),
    transfer: hold
      ? transferViewOf(hold, {
          number: reservation.number,
          guestName: `${firstName} ${loaded.guest.lastName}`.trim(),
          arrival: reservation.arrival,
          departure: reservation.departure,
          total,
          timeZone: found.hotel.timeZone,
          hotelWhatsApp: found.site.whatsapp,
          bookAgain: found.site.on ? bookingSitePath(found.site.slug) : null,
        })
      : null,
  }
}

export async function readSiteBooking(
  db: Database,
  where: { reservationId: string } | { token: string },
  options: Options = {},
): Promise<SiteBooking> {
  const found = await findBooking(db, where)
  if (!found) throw bookingNotFound()
  const { loaded } = await load(db, found, options)
  return view(db, found, loaded)
}

export async function cancelSiteBooking(
  db: Database,
  token: string,
  options: Options = {},
): Promise<SiteBooking> {
  const found = await findBooking(db, { token })
  if (!found) throw bookingNotFound()
  const { access, loaded } = await load(db, found, options)
  if (loaded.reservation.status === 'cancelled') return view(db, found, loaded)
  if (!freeToCancel(loaded, found.hotel, new Date())) {
    throw new SiteProblem(
      409,
      'NOT_FREE',
      'This booking can no longer be cancelled online. Call the hotel to change or cancel.',
    )
  }
  await cancelReservation(
    db,
    access,
    {
      idempotencyKey: newId(),
      reservationId: loaded.reservation.id,
      version: versionOf(loaded),
      reason: 'guest_request',
      reasonText: SITE_CANCEL_REASON,
    },
    // A paid booking keeps its money as credit, listed for the desk to refund (Stage 4 brick 2).
    { underLock: onSiteCancel },
  )
  return readSiteBooking(db, { token }, options)
}

const whereOf = (found: Found) => ({
  organizationId: found.booking.organizationId,
  propertyId: found.hotel.id,
  entityId: found.hotel.entityId,
  liveSince: found.hotel.liveSince,
  reservationId: found.booking.reservationId,
})

async function byToken(token: string, db: Database) {
  const found = await findBooking(db, { token })
  if (!found) throw bookingNotFound()
  return found
}

// Paystack's callback page and its polling: Verify the booking's checkout now (the webhook and the
// server's job record it too), then the booking as it stands.
export async function checkSiteBooking(
  deps: SiteDeps,
  token: string,
  options: Options = {},
): Promise<SiteBooking> {
  const found = await byToken(token, deps.db)
  if (found.booking.paymentStatus && deps.paystack) {
    await checkCheckout(deps.paystack, found.booking.reservationId)
  }
  return readSiteBooking(deps.db, { token }, options)
}

// Try again: a new Paystack transaction for the same booking while its hold lasts.
export async function retrySitePayment(
  deps: SiteDeps,
  token: string,
  options: Options = {},
): Promise<SiteConfirmed> {
  const found = await byToken(token, deps.db)
  if (found.booking.paymentStatus !== 'awaiting' || !deps.paystack) throw holdOver()
  const checkoutUrl = await checkoutUrlFor(deps.paystack, whereOf(found), true)
  return { ...(await readSiteBooking(deps.db, { token }, options)), checkoutUrl }
}

// "I've paid" (decision 0055): the page opens the hotel's WhatsApp itself; here the desk is told.
// Never confirms anything.
export async function siteSaidPaid(
  db: Database,
  token: string,
  options: Options = {},
): Promise<SiteBooking> {
  const found = await byToken(token, db)
  const { loaded } = await load(db, found, options)
  await guestSaidPaid(db, {
    reservationId: loaded.reservation.id,
    number: loaded.reservation.number,
    guestName:
      `${found.booking.guestFirstName || loaded.guest.firstName} ${loaded.guest.lastName}`.trim(),
  })
  return readSiteBooking(db, { token }, options)
}

// Demo Paystack's page on a local server: the guest pays.
export async function demoPaySite(
  deps: SiteDeps,
  token: string,
  options: Options = {},
): Promise<SiteBooking> {
  const found = await byToken(token, deps.db)
  if (!deps.paystack) throw bookingNotFound()
  await demoPay(deps.paystack, found.booking.reservationId)
  return readSiteBooking(deps.db, { token }, options)
}
