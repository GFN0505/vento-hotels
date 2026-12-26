// Confirm booking on the booking site: one transaction through bookInTx (the desk's booking
// service), in its lock order, re-checking rooms left (never the overbooking limit), restrictions
// and the plan, and re-quoting: the guest never sends a price. A double tap or a retry with the same
// key returns the same booking. The desk hears of it in the same transaction (a notification).
import { randomBytes } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import {
  nightsBetween,
  normalizePhone,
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
import { reservations } from '../db/schema/reservations.ts'
import { queueMessages } from '../guest-messages/queue.ts'
import { matchIncomingGuest } from '../guests/profiles/match.ts'
import { chatForSiteRef, linkSiteBookingToChat } from '../inbox/link.ts'
import { notify } from '../notifications/notify.ts'
import type { PaystackDeps } from '../paystack/context.ts'
import { type BookOptions, bookInTx, type CreateInput } from '../reservations/book.ts'
import type { Tx } from '../reservations/context.ts'
import type { GuestChoice } from '../reservations/guests.ts'
import { holdForTransferInTx, NoTransferAccount } from '../transfer-holds/hold.ts'
import { hashAddress, type LoadedSite, SITE_ACTOR } from './access.ts'
import { checkoutUrlFor } from './checkout.ts'
import { badDates, guaranteeNeeded, payOff, rateGone, SiteProblem } from './errors.ts'
import { readSiteBooking } from './manage.ts'
import {
  holdEnd,
  PAY_AT_HOTEL,
  type PaySetup,
  sellable,
  sitePaySetup,
  siteRequestInTx,
} from './pay.ts'
import { FREE_POLICY, freeAllowed, freeHoldEnd, guaranteePolicy } from './reserve.ts'
import { requireSiteDates } from './rooms.ts'
import { refuseTwin } from './twins.ts'

export const newManageToken = () => randomBytes(12).toString('base64url')

// The words the desk reads in the booking's notes: the arrival time first, then the guest's note.
function notesOf(input: { arrivalTime?: string | undefined; note?: string | undefined }) {
  const parts = [input.arrivalTime ? `Arriving around ${input.arrivalTime}` : '', input.note ?? '']
  return parts.filter(Boolean).join(' · ') || undefined
}

// The guest of an incoming booking: the profile the group's one matching rule finds (Stage 4 brick
// 9, guests/profiles/match.ts), else a new one. Only matched, never changed: a guest booking online
// can't rewrite a profile, and nothing of the profile is shown back to them.
export async function guestChoice(
  tx: Tx,
  organizationId: string,
  input: {
    firstName: string
    lastName: string
    phone?: string | undefined
    email?: string | undefined
  },
): Promise<GuestChoice> {
  const found = await matchIncomingGuest(tx, organizationId, input)
  if (found) return { kind: 'existing', id: found }
  return {
    kind: 'new',
    fields: {
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      email: input.email,
      // Not given: asked at check-in with the ID, never guessed (B6).
      nationality: null,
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
  {
    askTwins,
    ...options
  }: Pick<BookOptions, 'bookedAt' | 'bookedOnBusinessDate'> & {
    // Ask before booking a guest twice for the same nights (every guest's own Confirm).
    askTwins?: boolean
  } = {},
  // Stage 4 brick 2: what the site asks to pay now (none: pay at the hotel).
  pay: PaySetup = PAY_AT_HOTEL,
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
  if (askTwins) {
    await refuseTwin(
      tx,
      { organizationId: access.organizationId, propertyId: loaded.hotel.id },
      input,
    )
  }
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
  // Decision 0056: the hotel's settings decide what may be chosen, never the page. Left out, the
  // guarantee when the site takes money.
  const free = pay.rail === null || input.reserve === 'free'
  if (free && !freeAllowed(loaded.site, pay, input)) throw guaranteeNeeded()
  // Paystack holds 30 minutes; a transfer the hotel's own time (decision 0055).
  const holdUntil = holdEnd(options.bookedAt, pay.transfer?.holdMinutes)
  const booked = await bookInTx(tx, access, create, {
    trustQuote: true,
    noOverbooking: true,
    site: {
      clientIpHash: hashAddress(address),
      pay: {
        payNow: (stay) => {
          // A non-refundable plan is paid now; with no way to take it, it isn't sold here.
          if (!sellable(pay, stay.nonRefundable) || (free && stay.nonRefundable)) throw rateGone()
          return free ? null : sitePayNow(pay.setting, stay)
        },
        holdUntil,
        policy: (paysNow) => (paysNow ? guaranteePolicy(loaded.site, pay.setting) : FREE_POLICY),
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
    guestPhone: input.phone ? normalizePhone(input.phone) : null,
    guestEmail: input.email?.trim() || null,
    clientIpHash: hashAddress(address),
    // Nothing paid now: the room is held until the cut-off on the arrival day (decision 0056).
    ...(booked.sitePay
      ? {}
      : {
          releaseAt: freeHoldEnd(
            loaded.site,
            loaded.hotel,
            input.arrival,
            options.bookedAt ?? new Date(),
          ),
          releaseStatus: 'holding' as const,
        }),
    // A transfer's hold is its own record (decision 0055), so Paystack's checks never touch it.
    ...(booked.sitePay && pay.rail === 'paystack'
      ? {
          payNow: booked.sitePay.amount,
          payKind: booked.sitePay.kind,
          paymentHoldUntil: holdUntil,
          paymentStatus: 'awaiting' as const,
        }
      : {}),
  })
  // Not paying now: the confirmation, queued after the site row so it reaches the booker's own
  // phone and email (a site booking paying now gets it from booking-site/paid.ts).
  if (!booked.sitePay) await queueMessages(tx, { reservationId: booked.id, kind: 'confirmation' })
  // Decision 0055: held for a transfer to the hotel's account; "How to pay" is queued with it.
  if (booked.sitePay && pay.rail === 'transfer' && pay.transfer) {
    try {
      await holdForTransferInTx(tx, {
        organizationId: access.organizationId,
        propertyId: loaded.hotel.id,
        entityId: loaded.hotel.entityId,
        liveSince: loaded.hotel.liveSince,
        reservationId: booked.id,
        source: 'booking_site',
        kind: booked.sitePay.kind,
        amount: booked.sitePay.amount,
        holdUntil,
        accountId: pay.transfer.accountId,
        actorName: SITE_ACTOR,
      })
    } catch (error) {
      // The account was archived between the quote and the booking: nothing is booked.
      if (error instanceof NoTransferAccount) throw payOff()
      throw error
    }
  }
  // The checkout request in the same transaction; Paystack is asked after it commits.
  if (booked.sitePay && pay.rail === 'paystack') {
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
  const pay = await sitePaySetup(db, loaded, Boolean(deps.paystack))
  let reservationId: string
  try {
    reservationId = await db.transaction((tx) =>
      bookOnSiteInTx(tx, loaded, input, address, { askTwins: true }, pay),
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
