// Everything one message needs about its reservation, guest, hotel and the hotel's message
// settings, read in one go; and the placeholder values made from it. Amounts are worded here
// (₦ for naira), dates as "25 Nov 2026".
import {
  DEFAULT_SMS_SENDER,
  DEFAULT_TEMPLATES,
  dec,
  formatNaira,
  formatPhone,
  formatRateDate,
  GUEST_MESSAGE_ON_BY_DEFAULT,
  type GuestMessageKind,
  nightsBetween,
  type PlaceholderValues,
  toAmount,
  transferAccountLine,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { bookingSites, siteBookings } from '../db/schema/booking-site.ts'
import { guestMessageSettings, guestMessageTemplates } from '../db/schema/guest-messages.ts'
import { guests, reservations } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { transferHolds } from '../db/schema/transfer-holds.ts'
import { holdTimeWords } from '../transfer-holds/guest.ts'
import { releaseAt } from '../transfer-holds/release.ts'

type Reader = Pick<Database, 'select' | 'execute'>

export type MessageFacts = NonNullable<Awaited<ReturnType<typeof loadFacts>>>

export async function loadFacts(db: Reader, reservationId: string) {
  const [row] = await db
    .select({
      reservation: {
        id: reservations.id,
        organizationId: reservations.organizationId,
        propertyId: reservations.propertyId,
        number: reservations.number,
        status: reservations.status,
        source: reservations.source,
        arrival: reservations.arrival,
        departure: reservations.departure,
        quotedTotal: reservations.quotedTotal,
        currency: reservations.currency,
        guestId: reservations.guestId,
      },
      guest: {
        firstName: guests.firstName,
        phone: guests.phone,
        email: guests.email,
        optedOutAt: guests.reviewRequestsOptedOutAt,
      },
      hotel: {
        name: properties.name,
        addressLine1: properties.addressLine1,
        area: properties.area,
        state: properties.state,
        timeZone: properties.timeZone,
        checkInTime: properties.checkInTime,
        // The hotel's own sending address (decision 0049), booking site or not.
        emailSender: properties.emailSender,
        emailFromAddress: properties.emailFromAddress,
      },
      sitePhone: bookingSites.phone,
      manageToken: siteBookings.manageToken,
      siteFirstName: siteBookings.guestFirstName,
      freeHold: { until: siteBookings.releaseAt, status: siteBookings.releaseStatus },
      site: { id: siteBookings.id, phone: siteBookings.guestPhone, email: siteBookings.guestEmail },
    })
    .from(reservations)
    .innerJoin(
      guests,
      and(
        eq(guests.organizationId, reservations.organizationId),
        eq(guests.id, reservations.guestId),
      ),
    )
    .innerJoin(
      properties,
      and(
        eq(properties.organizationId, reservations.organizationId),
        eq(properties.id, reservations.propertyId),
      ),
    )
    .leftJoin(
      bookingSites,
      and(
        eq(bookingSites.organizationId, reservations.organizationId),
        eq(bookingSites.propertyId, reservations.propertyId),
      ),
    )
    .leftJoin(
      siteBookings,
      and(
        eq(siteBookings.organizationId, reservations.organizationId),
        eq(siteBookings.reservationId, reservations.id),
      ),
    )
    .where(eq(reservations.id, reservationId))
  if (!row) return null
  const { organizationId, propertyId } = row.reservation
  const [settings, templates, extra, holds] = await Promise.all([
    hotelSettings(db, organizationId, propertyId),
    db
      .select()
      .from(guestMessageTemplates)
      .where(
        and(
          eq(guestMessageTemplates.organizationId, organizationId),
          eq(guestMessageTemplates.propertyId, propertyId),
        ),
      ),
    db.execute<{ room_types: string | null; paid: string; checked_out_at: string | null }>(sql`
      select
        (select string_agg(distinct rt.name, ', ') from stays s
          join room_types rt on rt.id = s.room_type_id
          where s.reservation_id = ${reservationId}::uuid and s.status::text <> 'cancelled') as room_types,
        (select coalesce(sum(case when p.direction::text = 'in' then p.amount_ngn else -p.amount_ngn end), 0)::numeric(14,2)::text
          from payments p join folios f on f.id = p.folio_id
          where f.reservation_id = ${reservationId}::uuid) as paid,
        (select max(s.checked_out_at)::text from stays s where s.reservation_id = ${reservationId}::uuid) as checked_out_at`),
    // Decision 0055: the transfer the booking is held for, as the guest was told it.
    db.select().from(transferHolds).where(eq(transferHolds.reservationId, reservationId)),
  ])
  const more = extra.rows[0]
  // A site booking (the site, or a chat's booking link) is answered at the contact typed on the
  // site, never the matched profile's (Stage 4 brick 9). Rows from before brick 9 have neither.
  const { site, ...rest } = row
  const typed = site?.id && (site.phone || site.email)
  const guest = typed ? { ...row.guest, phone: site.phone, email: site.email } : row.guest
  return {
    ...rest,
    guest,
    settings,
    templates: new Map(templates.map((t) => [t.kind, t])),
    roomTypes: more?.room_types ?? null,
    paid: toAmount(more?.paid ?? '0'),
    hold: holds[0] ?? null,
  }
}

export async function hotelSettings(db: Reader, organizationId: string, propertyId: string) {
  const [settings] = await db
    .select()
    .from(guestMessageSettings)
    .where(
      and(
        eq(guestMessageSettings.organizationId, organizationId),
        eq(guestMessageSettings.propertyId, propertyId),
      ),
    )
  return settings ?? null
}

export function templateTexts(facts: Pick<MessageFacts, 'templates'>, kind: GuestMessageKind) {
  const row = facts.templates.get(kind)
  return {
    on: row?.on ?? GUEST_MESSAGE_ON_BY_DEFAULT.has(kind),
    whatsappStatus: row?.whatsappStatus ?? 'not_set_up',
    emailSubject: row?.emailSubject ?? DEFAULT_TEMPLATES[kind].emailSubject,
    emailText: row?.emailText ?? DEFAULT_TEMPLATES[kind].emailText,
    smsText: row?.smsText ?? DEFAULT_TEMPLATES[kind].smsText,
  }
}

export const smsSender = (settings: { smsSenderId: string } | null) =>
  settings?.smsSenderId ?? DEFAULT_SMS_SENDER

export function moneyWords(amount: string, currency: string): string {
  if (currency === 'NGN') return formatNaira(amount)
  return `${currency} ${new Intl.NumberFormat('en-NG', { minimumFractionDigits: 2 }).format(
    Number(dec(amount).toFixed(2)),
  )}`
}

export function hotelAddress(hotel: {
  addressLine1: string | null
  area: string | null
  state: string | null
}): string | null {
  return [hotel.addressLine1, hotel.area, hotel.state].filter(Boolean).join(', ') || null
}

export function valuesOf(facts: MessageFacts, publicBaseUrl: string): PlaceholderValues {
  const { reservation, hotel } = facts
  const nights = nightsBetween(reservation.arrival, reservation.departure)
  const total = toAmount(reservation.quotedTotal)
  const balance = dec(total).minus(facts.paid)
  return {
    guest_first_name: facts.siteFirstName || facts.guest.firstName,
    hotel_name: hotel.name,
    arrival_date: formatRateDate(reservation.arrival),
    departure_date: formatRateDate(reservation.departure),
    nights: `${nights} ${nights === 1 ? 'night' : 'nights'}`,
    room_type: facts.roomTypes,
    reservation_number: reservation.number,
    total: moneyWords(total, reservation.currency),
    amount_paid: moneyWords(facts.paid, 'NGN'),
    balance: moneyWords(toAmount(balance.lessThan(0) ? '0' : balance), reservation.currency),
    manage_link: facts.manageToken ? `${publicBaseUrl}/book/manage/${facts.manageToken}` : null,
    hotel_address: hotelAddress(hotel),
    hotel_phone: facts.sitePhone ? formatPhone(facts.sitePhone) : null,
    check_in_time: hotel.checkInTime.slice(0, 5),
    review_link: facts.settings?.reviewLink ?? null,
    pay_amount: facts.hold ? moneyWords(facts.hold.amount, 'NGN') : null,
    transfer_account: facts.hold ? transferAccountLine(facts.hold) : null,
    held_until:
      facts.freeHold?.until && facts.freeHold.status !== 'kept'
        ? holdTimeWords(facts.freeHold.until, hotel.timeZone)
        : null,
    pay_by: facts.hold ? holdTimeWords(releaseAt(facts.hold), hotel.timeZone) : null,
  }
}
