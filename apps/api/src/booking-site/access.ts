// Who the booking site acts as, and the site a slug names. A guest has no session: the hotel comes
// only from the slug (or the manage token), and the site books through the same services as the
// desk with an access of its own: that one hotel of that one group, reservation.manage and nothing
// else, no person ("Booking site" by name, no member, no device).
import { createHash } from 'node:crypto'
import {
  addDays,
  calendarDateIn,
  type Feature,
  formatPhone,
  PERMISSION_KEYS,
  type Permission,
  type PermissionRule,
  SITE_MAX_DAYS_AHEAD,
  type SiteHotel,
} from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import { properties } from '../db/schema/tenancy.ts'
import { type Access, loadFeatures } from '../tenancy/access.ts'

export const SITE_ACTOR = 'Booking site'

type Reader = Pick<Database, 'select'>

const SITE_PERMISSIONS: readonly Permission[] = ['reservation.manage']

export function siteAccess(
  organizationId: string,
  propertyId: string,
  features: Feature[],
): Access {
  const rules = Object.fromEntries(
    PERMISSION_KEYS.map((key) => [
      key,
      { allowed: SITE_PERMISSIONS.includes(key), limit: key === 'stay.rate_override' ? '0' : null },
    ]),
  ) as Record<Permission, PermissionRule>
  return {
    organizationId,
    // Empty: no person acted (personOf in tenancy/access.ts writes null for them).
    userId: '',
    memberId: '',
    userName: SITE_ACTOR,
    // The role is only a label here: what the site may do comes from `rules` (reservation.manage).
    role: 'viewer',
    allProperties: false,
    propertyIds: [propertyId],
    rules,
    features,
    deviceId: null,
  }
}

// A network address as a hash: enough to tell one sender's bookings apart in a review, never the
// address itself (NDPA 2023).
export const hashAddress = (address: string) =>
  createHash('sha256').update(`vento-site:${address}`).digest('hex').slice(0, 32)

const hotelColumns = {
  id: properties.id,
  organizationId: properties.organizationId,
  name: properties.name,
  addressLine1: properties.addressLine1,
  area: properties.area,
  state: properties.state,
  businessDate: properties.businessDate,
  timeZone: properties.timeZone,
  checkInTime: properties.checkInTime,
  checkOutTime: properties.checkOutTime,
  // Stage 4 brick 2: the owning company's Paystack takes the site's payments.
  entityId: properties.entityId,
  liveSince: properties.liveSince,
}

export type LoadedSite = {
  site: typeof bookingSites.$inferSelect
  hotel: {
    id: string
    organizationId: string
    name: string
    addressLine1: string | null
    area: string | null
    state: string | null
    businessDate: string
    timeZone: string
    checkInTime: string
    checkOutTime: string
    entityId: string
    liveSince: string | null
  }
  access: Access
}

// The site a slug names, or null for every reason there isn't one (unknown, switched off, the
// hotel archived, the group's booking_engine or front_desk off): the page says the same either way.
export async function loadSite(
  db: Reader,
  slug: string,
  options: { allFeatures?: boolean } = {},
): Promise<LoadedSite | null> {
  if (!/^[a-z0-9-]{3,60}$/.test(slug)) return null
  const [row] = await db
    .select({ site: bookingSites, hotel: hotelColumns })
    .from(bookingSites)
    .innerJoin(
      properties,
      and(
        eq(properties.organizationId, bookingSites.organizationId),
        eq(properties.id, bookingSites.propertyId),
      ),
    )
    .where(
      and(eq(bookingSites.slug, slug), eq(bookingSites.on, true), isNull(properties.archivedAt)),
    )
    .limit(1)
  if (!row) return null
  const features = await loadFeatures(db, row.site.organizationId, options.allFeatures ?? false)
  if (!features.includes('booking_engine') || !features.includes('front_desk')) return null
  return {
    ...row,
    access: siteAccess(row.site.organizationId, row.hotel.id, features),
  }
}

// The first arrival the site takes (the later of the business date and today at the hotel), and
// the last (365 days from today).
export function arrivalWindow(hotel: Pick<LoadedSite['hotel'], 'businessDate' | 'timeZone'>) {
  const today = calendarDateIn(hotel.timeZone)
  // Dates as text sort as dates: the later of the two.
  const first = [today, hotel.businessDate].sort().at(-1) ?? today
  return { first, last: addDays(today, SITE_MAX_DAYS_AHEAD) }
}

export const photoUrl = (name: string | null | undefined) =>
  name ? `/api/book/photos/${name}` : null

export const photoUrls = (names: readonly string[] | undefined) =>
  (names ?? []).map((name) => `/api/book/photos/${name}`)

export function siteHotelView(loaded: Pick<LoadedSite, 'site' | 'hotel'>): Omit<SiteHotel, 'open'> {
  const { site, hotel } = loaded
  const window = arrivalWindow(hotel)
  return {
    name: hotel.name,
    address: [hotel.addressLine1, hotel.area, hotel.state].filter(Boolean).join(', ') || null,
    phone: site.phone ? formatPhone(site.phone) : null,
    whatsapp: site.whatsapp ? formatPhone(site.whatsapp) : null,
    checkInTime: hotel.checkInTime.slice(0, 5),
    checkOutTime: hotel.checkOutTime.slice(0, 5),
    cancellationText: site.cancellationText,
    coverPhoto: photoUrl(site.coverPhoto),
    firstArrival: window.first,
    lastArrival: window.last,
  }
}
