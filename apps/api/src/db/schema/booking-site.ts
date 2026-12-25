// The booking site (Stage 4 brick 1, spec: docs/specs/stage-4-booking-site.md): one row per hotel
// (on or off, its link, the words and contact on the page, the cover photo), a room type's photo and
// two lines, the photos as stored (a random public name, never an id), and one row per booking made
// on the site with its private manage token. A rate plan's "On the booking site" is on rate_plans.
import type { GuaranteeDates } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { bankAccounts } from './finance.ts'
import { reservations } from './reservations.ts'
import { roomTypes } from './rooms.ts'
import { properties } from './tenancy.ts'

// What the site asks a guest to pay when booking (Stage 4 brick 2, decision 0039).
export const sitePaymentEnum = pgEnum('site_payment', ['hotel', 'deposit', 'full'])
export const siteDepositRuleEnum = pgEnum('site_deposit_rule', ['first_night', 'percent'])
// A site booking that asked for money: held unpaid, paid, or released when the hold ran out.
export const sitePaymentStatusEnum = pgEnum('site_payment_status', ['awaiting', 'paid', 'released'])
// A room reserved free (decision 0056): held until its cut-off, kept by the desk or by money on the
// folio, released at the cut-off, or ended another way (checked in, cancelled, no-show).
export const siteReleaseStatusEnum = pgEnum('site_release_status', [
  'holding',
  'kept',
  'released',
  'ended',
])

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const inHotel = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')

export const bookingSites = pgTable(
  'booking_sites',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    on: boolean().notNull().default(false),
    // Unique across every group: /book/<slug> is one address on our domain (decision 0039).
    slug: text().notNull(),
    cancellationText: text().notNull().default(''),
    phone: text(),
    whatsapp: text(),
    // A booking_site_photos name.
    coverPhoto: text(),
    // Stage 4 brick 2: pay at the hotel, a deposit (the first night, or a percentage) or all of it.
    payment: sitePaymentEnum().notNull().default('hotel'),
    depositRule: siteDepositRuleEnum(),
    depositPercent: numeric({ precision: 5, scale: 2, mode: 'string' }),
    // Decision 0055: with no usable Paystack, the deposit or full payment by bank transfer to the
    // account shown (null: the hotel's guest transfer account), held this long unpaid.
    transferOn: boolean().notNull().default(false),
    transferAccountId: uuid(),
    transferHoldMinutes: integer().notNull().default(120),
    // Decision 0056: beside the guarantee, guests may reserve free; the room is held until this time
    // on the arrival day. A guarantee is refunded in full until this many hours before check-in.
    // Nights that always need the guarantee: [{ from, to }].
    freeReserve: boolean().notNull().default(true),
    releaseAt: time().notNull().default('18:00'),
    guaranteeFreeHours: integer().notNull().default(48),
    guaranteeDates: jsonb().$type<GuaranteeDates[]>().notNull().default([]),
    ...timestamps,
  },
  (t) => [
    inHotel('booking_sites_property_fk', t),
    foreignKey({
      name: 'booking_sites_transfer_account_fk',
      columns: [t.organizationId, t.transferAccountId],
      foreignColumns: [bankAccounts.organizationId, bankAccounts.id],
    }).onDelete('restrict'),
    index().on(t.transferAccountId),
    check('booking_sites_guarantee_free_hours', sql`${t.guaranteeFreeHours} between 0 and 720`),
    check('booking_sites_transfer_hold', sql`${t.transferHoldMinutes} between 30 and 1440`),
    check(
      'booking_sites_deposit',
      sql`(${t.payment}::text = 'deposit') = (${t.depositRule} is not null) and (${t.depositRule}::text = 'percent') = (${t.depositPercent} is not null) and (${t.depositPercent} is null or ${t.depositPercent} between 10 and 100)`,
    ),
    uniqueIndex('booking_sites_property_unique').on(t.propertyId),
    uniqueIndex('booking_sites_slug_unique').on(t.slug),
    index().on(t.organizationId),
    check('booking_sites_slug', sql`${t.slug} ~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$'`),
    check('booking_sites_cancellation', sql`char_length(${t.cancellationText}) <= 300`),
  ],
)

export const bookingSiteRoomTypes = pgTable(
  'booking_site_room_types',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    roomTypeId: uuid()
      .notNull()
      .references(() => roomTypes.id, { onDelete: 'restrict' }),
    description: text().notNull().default(''),
    // booking_site_photos names, in the order guests see them (at most 6).
    photos: text().array().notNull().default(sql`'{}'::text[]`),
    // The one photo before there were several: no longer read or written, dropped in a later step.
    photo: text(),
    ...timestamps,
  },
  (t) => [
    inHotel('booking_site_room_types_property_fk', t),
    uniqueIndex('booking_site_room_types_room_type_unique').on(t.roomTypeId),
    index().on(t.organizationId),
    check('booking_site_room_types_description', sql`char_length(${t.description}) <= 160`),
  ],
)

export const bookingSitePhotos = pgTable(
  'booking_site_photos',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    // The public name in /api/book/photos/<name>: 16 random characters and the extension.
    name: text().notNull(),
    storageKey: text().notNull(),
    contentType: text().notNull(),
    ...timestamps,
  },
  (t) => [
    inHotel('booking_site_photos_property_fk', t),
    uniqueIndex('booking_site_photos_name_unique').on(t.name),
    index().on(t.organizationId),
  ],
)

export const siteBookings = pgTable(
  'site_bookings',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    reservationId: uuid()
      .notNull()
      .references(() => reservations.id, { onDelete: 'restrict' }),
    // The manage link's token (12 random bytes, base64url): the only key to the booking online.
    manageToken: text().notNull(),
    // The first name typed on the site: what the manage page greets, never the matched profile's.
    guestFirstName: text().notNull().default(''),
    // Stage 4 brick 9: the phone (E.164) and email typed on the site. The confirmation and later
    // messages go here, never to the matched profile's contact: a booking that joins a profile
    // can't send its details to someone else's phone or inbox.
    guestPhone: text(),
    guestEmail: text(),
    // A hash of the guest's network address, for abuse reviews; never the address itself.
    clientIpHash: text().notNull(),
    // Stage 4 brick 2: what the site asked to pay now (the hotel receives it; the fee is on the
    // request), whether it was a deposit or the whole stay, the hold's end, and where it stands.
    payNow: amount(),
    payKind: sitePaymentEnum(),
    paymentHoldUntil: timestamptz(),
    paymentStatus: sitePaymentStatusEnum(),
    // Decision 0056: reserved free, held until this moment (the cut-off, or later when the guest
    // says they're coming). Both null for a guaranteed booking.
    releaseAt: timestamptz(),
    releaseStatus: siteReleaseStatusEnum(),
    ...timestamps,
  },
  (t) => [
    index('site_bookings_holding_index').on(t.releaseAt).where(sql`${t.releaseStatus} = 'holding'`),
    check('site_bookings_release', sql`(${t.releaseAt} is null) = (${t.releaseStatus} is null)`),
    index('site_bookings_awaiting_index')
      .on(t.paymentHoldUntil)
      .where(sql`${t.paymentStatus} = 'awaiting'`),
    check(
      'site_bookings_payment',
      sql`(${t.paymentStatus} is null) = (${t.payNow} is null) and (${t.payNow} is null) = (${t.payKind} is null) and (${t.payNow} is null) = (${t.paymentHoldUntil} is null) and (${t.payNow} is null or ${t.payNow} > 0) and (${t.payKind} is null or ${t.payKind}::text <> 'hotel')`,
    ),
    inHotel('site_bookings_property_fk', t),
    uniqueIndex('site_bookings_reservation_unique').on(t.reservationId),
    uniqueIndex('site_bookings_manage_token_unique').on(t.manageToken),
    index().on(t.organizationId),
    check('site_bookings_token', sql`${t.manageToken} ~ '^[A-Za-z0-9_-]{16}$'`),
  ],
)
