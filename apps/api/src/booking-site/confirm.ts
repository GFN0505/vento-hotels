// Confirm booking on the booking site: one transaction through bookInTx (the desk's booking
// service), in its lock order, re-checking rooms left (never the overbooking limit), restrictions
// and the plan, and re-quoting: the guest never sends a price. A double tap or a retry with the same
// key returns the same booking. The desk hears of it in the same transaction (a notification).
import { randomBytes } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import {
  nightsBetween,
  SITE_SOLD_OUT,
  type SiteConfirmed,
  siteConfirmInputSchema,
  sitePayNow,
} from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { siteBookings } from '../db/schema/booking-site.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { guests, reservations } from '../db/schema/reservations.ts'
import { chatForSiteRef, linkSiteBookingToChat } from '../inbox/link.ts'
import { notify } from '../notifications/notify.ts'
import type { PaystackDeps } from '../paystack/context.ts'
import { type BookOptions, bookInTx, type CreateInput } from '../reservations/book.ts'
import type { Tx } from '../reservations/context.ts'
import { hashAddress, type LoadedSite } from './access.ts'
import { checkoutUrlFor } from './checkout.ts'
import { badDates, rateGone, SiteProblem } from './errors.ts'
import { readSiteBooking } from './manage.ts'
import { holdEnd, type PaySetup, sellable, sitePaySetup, siteRequestInTx } from './pay.ts'
import { requireSiteDates } from './rooms.ts'

export const newManageToken = () => randomBytes(12).toString('base64url')

// The words the desk reads in the booking's notes: the arrival time first, then the guest's note.
function notesOf(input: { arrivalTime?: string | undefined; note?: string | undefined }) {
  const parts = [input.arrivalTime ? `Arriving around ${input.arrivalTime}` : '', input.note ?? '']
  return parts.filter(Boolean).join(' · ') || undefined
}

// The guest of the group with this phone AND this email AND this name (any case), else a new one:
// a stranger who knows someone's phone number can't attach a booking to their profile or see their
// name. Only matched, never changed: a guest booking online can't rewrite a profile.
export async function guestChoice(
  tx: Tx,
  organizationId: string,
  input: {
    firstName: string
    lastName: string
    phone?: string | undefined
    email?: string | undefined
  },
): Promise<CreateInput['guest']> {
  const [found] =
    input.phone && input.email
      ? await tx
          .select({ id: guests.id })
          .from(guests)
          .where(
            and(
              eq(guests.organizationId, organizationId),
              isNull(guests.archivedAt),
              eq(guests.phone, input.phone),
              sql`lower(${guests.email}) = lower(${input.email})`,
              sql`lower(${guests.firstName}) = lower(${input.firstName})`,
              sql`lower(${guests.lastName}) = lower(${input.lastName})`,
            ),
          )
          .orderBy(guests.createdAt)
          .limit(1)
      : []
  if (found) return { kind: 'existing', id: found.id }
  return {
    kind: 'new',
    fields: {
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      email: input.email,
      // Asked at check-in with the ID; the site doesn't ask a guest for it.
      nationality: 'NG',
    },
  }
}

// The plan must still be on the site, open to anyone, at this hotel: checked inside the booking.
async function requireSitePlan(tx: Tx, loaded: LoadedSite, ratePlanId: string) {
  const [plan] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(
      and(
        eq(ratePlans.id, ratePlanId),
        eq(ratePlans.organizationId, loaded.site.organizationId),
        eq(ratePlans.propertyId, loaded.hotel.id),
        eq(ratePlans.onBookingSite, true),
        eq(ratePlans.bookableBy, 'anyone'),
        isNull(ratePlans.archivedAt),
      ),
    )
  if (!plan) throw rateGone()
}

// What the desk services answer, in the guest's words.
function siteProblemOf(error: unknown): unknown {
  if (!(error instanceof ORPCError)) return error
  const code = (error.data as { code?: string } | undefined)?.code
  if (code === 'SOLD_OUT') return new SiteProblem(409, 'SOLD_OUT', SITE_SOLD_OUT)
  if (code === 'RESTRICTION_REASON_REQUIRED' || code === 'PLAN_CORPORATE_ONLY') return rateGone()
  if (code === 'IDEMPOTENCY_CONFLICT') {
    return new SiteProblem(409, 'ALREADY_SENT', 'This booking was already sent. Start again.')
  }
  if (error.status === 400 || error.status === 404) {
    return new SiteProblem(400, 'NOT_BOOKABLE', error.message)
  }
  if (error.status === 409) return new SiteProblem(409, 'CONFLICT', error.message)
  return error
}

type Confirm = z.output<typeof siteConfirmInputSchema>

// The booking in the caller's transaction (the demo seed books its site guest this way): returns
// the reservation's id.
export async function bookOnSiteInTx(
  tx: Tx,
  loaded: LoadedSite,
  input: Confirm,
  address: string,
  options: Pick<BookOptions, 'bookedAt' | 'bookedOnBusinessDate'> = {},
  // Stage 4 brick 2: what the site asks to pay now (none: pay at the hotel).
  pay: PaySetup = { setting: { payment: 'hotel' }, fee: null },
): Promise<string> {
  const { access } = loaded
  // Twins of one request queue on bookInTx's own key lock, taken here first: the second then
  // finds the first's booking before matching the guest the first one created.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`booking:${access.organizationId}:${input.idempotencyKey}`}, 0))`,
  )
  const [replayed] = await tx
    .select({ id: reservations.id })
    .from(reservations)
    .innerJoin(siteBookings, eq(siteBookings.reservationId, reservations.id))
    .where(
      and(
        eq(reservations.organizationId, access.organizationId),
        eq(reservations.propertyId, loaded.hotel.id),
        eq(reservations.idempotencyKey, input.idempotencyKey),
      ),
    )
  if (replayed) return replayed.id
  const guest = await guestChoice(tx, access.organizationId, input)
  // Stage 4 brick 8: a booking from the assistant's link counts for the chat's channel, found by
  // the chat's reference at this hotel only. The link's `channel` is never trusted on its own: a
  // public parameter can't fake where a booking came from.
  const chat = input.chat
    ? await chatForSiteRef(tx, {
        organizationId: access.organizationId,
        propertyId: loaded.hotel.id,
        ref: input.chat,
      })
    : null
  const create: CreateInput = {
    idempotencyKey: input.idempotencyKey,
    propertyId: loaded.hotel.id,
    guest,
    source: chat?.channel ?? 'booking_engine',
    notes: notesOf(input),
    stays: Array.from({ length: input.rooms }, () => ({
      roomTypeId: input.roomTypeId,
      ratePlanId: input.ratePlanId,
      arrival: input.arrival,
      departure: input.departure,
      adults: input.adults,
      children: input.children,
      // Not compared (trustQuote): the price is the one quoted inside the locks.
      quoteHash: 'booking-site',
    })),
  }
  await requireSitePlan(tx, loaded, input.ratePlanId)
  const holdUntil = holdEnd(options.bookedAt)
  const booked = await bookInTx(tx, access, create, {
    trustQuote: true,
    noOverbooking: true,
    site: {
      clientIpHash: hashAddress(address),
      pay: {
        payNow: (stay) => {
          // A non-refundable plan is paid now; with no way to take it, it isn't sold here.
          if (!sellable(pay, stay.nonRefundable)) throw rateGone()
          return pay.fee ? sitePayNow(pay.setting, stay) : null
        },
        holdUntil,
      },
    },
    ...options,
  })
  // The key was used by a desk booking (never by the site, checked above): not this one.
  const [existing] = await tx
    .select({ id: siteBookings.id })
    .from(siteBookings)
    .where(eq(siteBookings.reservationId, booked.id))
  if (existing) return booked.id
  await tx.insert(siteBookings).values({
    organizationId: access.organizationId,
    propertyId: loaded.hotel.id,
    reservationId: booked.id,
    manageToken: newManageToken(),
    guestFirstName: input.firstName,
    clientIpHash: hashAddress(address),
    ...(booked.sitePay
      ? {
          payNow: booked.sitePay.amount,
          payKind: booked.sitePay.kind,
          paymentHoldUntil: holdUntil,
          paymentStatus: 'awaiting' as const,
        }
      : {}),
  })
  // The checkout request in the same transaction; Paystack is asked after it commits.
  if (booked.sitePay) {
    await siteRequestInTx(
      tx,
      {
        organizationId: access.organizationId,
        propertyId: loaded.hotel.id,
        entityId: loaded.hotel.entityId,
        liveSince: loaded.hotel.liveSince,
      },
      booked.id,
      holdUntil,
    )
  }
  if (chat) {
    const [made] = await tx
      .select({ guestId: reservations.guestId })
      .from(reservations)
      .where(eq(reservations.id, booked.id))
    if (made) {
      await linkSiteBookingToChat(tx, chat, {
        reservationId: booked.id,
        number: booked.number,
        guestId: made.guestId,
        phone: input.phone,
      })
    }
  }
  await notify(tx, {
    organizationId: access.organizationId,
    propertyId: loaded.hotel.id,
    eventKey: booked.id,
    subject: {
      kind: 'site_booking_received',
      reservationId: booked.id,
      number: booked.number,
      guestName: `${input.firstName} ${input.lastName}`,
      arrival: input.arrival,
      nights: nightsBetween(input.arrival, input.departure),
    },
  })
  return booked.id
}

export type SiteDeps = { db: Database; paystack: PaystackDeps | null }

// After the booking: Paystack's checkout link when the site asked for money now.
async function confirmed(
  deps: SiteDeps,
  loaded: LoadedSite,
  reservationId: string,
): Promise<SiteConfirmed> {
  const booking = await readSiteBooking(deps.db, { reservationId })
  if (booking.payment?.status !== 'awaiting' || !deps.paystack) {
    return { ...booking, checkoutUrl: null }
  }
  const checkoutUrl = await checkoutUrlFor(
    deps.paystack,
    {
      organizationId: loaded.site.organizationId,
      propertyId: loaded.hotel.id,
      entityId: loaded.hotel.entityId,
      liveSince: loaded.hotel.liveSince,
      reservationId,
    },
    false,
  )
  return { ...(await readSiteBooking(deps.db, { reservationId })), checkoutUrl }
}

export async function confirmSiteBooking(
  deps: SiteDeps,
  loaded: LoadedSite,
  body: unknown,
  address: string,
): Promise<SiteConfirmed> {
  const { db } = deps
  const parsed = siteConfirmInputSchema.safeParse(body)
  if (!parsed.success) {
    throw new SiteProblem(400, 'INVALID', parsed.error.issues[0]?.message ?? 'Check your details.')
  }
  const input = parsed.data
  // A bot filled the hidden field: nothing is booked, and it's told nothing useful.
  if (input.website) throw new SiteProblem(400, 'INVALID', "Couldn't book. Try again.")
  requireSiteDates(loaded, input)
  if (nightsBetween(input.arrival, input.departure) < 1) throw badDates('Check the dates.')
  const { access } = loaded
  const pay = deps.paystack
    ? await sitePaySetup(db, loaded)
    : { setting: { payment: 'hotel' as const }, fee: null }
  let reservationId: string
  try {
    reservationId = await db.transaction((tx) =>
      bookOnSiteInTx(tx, loaded, input, address, {}, pay),
    )
  } catch (error) {
    // Twins on two API processes: the second finds the first's booking by its key.
    if (
      isUniqueViolation(error) &&
      violatedConstraint(error) === 'reservations_organization_id_idempotency_key_unique'
    ) {
      const [row] = await db
        .select({ id: reservations.id })
        .from(reservations)
        .innerJoin(siteBookings, eq(siteBookings.reservationId, reservations.id))
        .where(
          and(
            eq(reservations.organizationId, access.organizationId),
            eq(reservations.propertyId, loaded.hotel.id),
            eq(reservations.idempotencyKey, input.idempotencyKey),
          ),
        )
      if (row) return confirmed(deps, loaded, row.id)
    }
    throw siteProblemOf(error)
  }
  return confirmed(deps, loaded, reservationId)
}
