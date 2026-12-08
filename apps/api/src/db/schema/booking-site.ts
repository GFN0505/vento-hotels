// The booking site (Stage 4 brick 1, spec: docs/specs/stage-4-booking-site.md): one row per hotel
// (on or off, its link, the words and contact on the page, the cover photo), a room type's photo and
// two lines, the photos as stored (a random public name, never an id), and one row per booking made
// on the site with its private manage token. A rate plan's "On the booking site" is on rate_plans.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { reservations } from './reservations.ts'
import { roomTypes } from './rooms.ts'
import { properties } from './tenancy.ts'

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
    ...timestamps,
  },
  (t) => [
    inHotel('booking_sites_property_fk', t),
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
    // A hash of the guest's network address, for abuse reviews; never the address itself.
    clientIpHash: text().notNull(),
    ...timestamps,
  },
  (t) => [
    inHotel('site_bookings_property_fk', t),
    uniqueIndex('site_bookings_reservation_unique').on(t.reservationId),
    uniqueIndex('site_bookings_manage_token_unique').on(t.manageToken),
    index().on(t.organizationId),
    check('site_bookings_token', sql`${t.manageToken} ~ '^[A-Za-z0-9_-]{16}$'`),
  ],
)
