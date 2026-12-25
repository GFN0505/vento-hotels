// The demo's booking sites (spec: docs/specs/stage-4-booking-site.md, "Demo seed"): Kora Victoria
// Island and Kora Ikeja on, with photos and two lines per room type, Best available and Bed &
// breakfast on the site (the others off), and one site booking at Victoria Island: Ada Okafor, two
// nights, arriving four days after the seed's business date, with her manage link printed.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { addDays, manageBookingPath, newId } from '@vento/shared'
import { and, eq, isNull, notInArray } from 'drizzle-orm'
import { type Actor, recordAudit } from '../audit/record.ts'
import { loadSite } from '../booking-site/access.ts'
import { bookOnSiteInTx } from '../booking-site/confirm.ts'
import {
  bookingSitePhotos,
  bookingSiteRoomTypes,
  bookingSites,
  siteBookings,
} from '../db/schema/booking-site.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import type { StorageProvider } from '../providers/storage.ts'
import type { Tx } from '../reservations/context.ts'

const TEXTS: Record<string, string> = {
  STQ: '24 m² · queen bed · work desk · rain shower. Quiet rooms on the garden side.',
  DLK: '32 m² · king bed · city view · rain shower. Our most booked room.',
  EXK: '40 m² · king bed · lounge access · city view. Space to work and unwind.',
  JRS: '55 m² · sitting area · kitchenette · sleeps 3. For longer stays and families.',
}
const ON_SITE = ['BAR', 'BB']
const PHONE = '+2348034567890'

// The demo group's links are the real ones; a test's group gets its own (links are unique across
// every group): its slug and the hotel's short code.
export function demoSiteSlug(groupSlug: string, hotel: 'vi' | 'ikeja' | 'abuja'): string {
  if (groupSlug === 'kora-hotels-group') {
    return { vi: 'kora-victoria-island', ikeja: 'kora-ikeja', abuja: 'kora-abuja' }[hotel]
  }
  return `${groupSlug.slice(0, 50).replace(/-+$/, '')}-${hotel}`
}

// Free stock photos standing in for the hotel's own (booking-photos/README.md), by room type
// code, in the order guests see them.
const COVER = 'cover'
const ROOM_PHOTOS: Record<string, string[]> = {
  STQ: ['standard-queen'],
  DLK: ['deluxe-king-1', 'deluxe-king-2'],
  EXK: ['executive-king'],
  JRS: ['junior-suite-1', 'junior-suite-2', 'junior-suite-3', 'junior-suite-4'],
}

const read = (file: string) =>
  readFileSync(new URL(`./booking-photos/${file}.jpg`, import.meta.url))

export type SitePhotoFile = { key: string; bytes: Uint8Array }

type Context = {
  organizationId: string
  groupSlug: string
  hotels: { vi: string; ikeja: string }
  businessDate: string
  actor: Actor
  // Photos only when there's storage to put them in (written after the transaction).
  withPhotos: boolean
}

export async function seedPhoto(
  tx: Tx,
  where: { organizationId: string; propertyId: string },
  file: string,
  files: SitePhotoFile[],
): Promise<string> {
  const name = `${randomBytes(12).toString('base64url')}.jpg`
  const storageKey = `booking-site/${where.organizationId}/${where.propertyId}/${name}`
  files.push({ key: storageKey, bytes: read(file) })
  await tx
    .insert(bookingSitePhotos)
    .values({ ...where, name, storageKey, contentType: 'image/jpeg' })
  return name
}

// The cover and every room type's photos, on a site already there (booking-photos-once.ts too).
export async function seedPhotos(
  tx: Tx,
  where: { organizationId: string; propertyId: string },
  files: SitePhotoFile[],
): Promise<void> {
  await tx
    .update(bookingSites)
    .set({ coverPhoto: await seedPhoto(tx, where, COVER, files) })
    .where(eq(bookingSites.propertyId, where.propertyId))
  const types = await tx
    .select({ id: roomTypes.id, code: roomTypes.code })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, where.propertyId), isNull(roomTypes.archivedAt)))
  for (const type of types) {
    const photos: string[] = []
    for (const file of ROOM_PHOTOS[type.code] ?? []) {
      photos.push(await seedPhoto(tx, where, file, files))
    }
    await tx
      .update(bookingSiteRoomTypes)
      .set({ photos })
      .where(eq(bookingSiteRoomTypes.roomTypeId, type.id))
  }
}

// One hotel's site: on, photos and two lines per room type, Best available and Bed & breakfast.
export async function seedHotel(
  tx: Tx,
  context: Pick<Context, 'organizationId' | 'businessDate' | 'actor' | 'withPhotos'>,
  propertyId: string,
  slug: string,
  files: SitePhotoFile[],
) {
  const { organizationId } = context
  const [site] = await tx
    .insert(bookingSites)
    .values({
      organizationId,
      propertyId,
      on: true,
      slug,
      cancellationText:
        'Reserve free and cancel any time. If you guarantee your room, you get it all back until 48 hours before check-in.',
      phone: PHONE,
      whatsapp: PHONE,
    })
    .returning()
  const types = await tx
    .select({ id: roomTypes.id, code: roomTypes.code })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, propertyId), isNull(roomTypes.archivedAt)))
  for (const type of types) {
    await tx.insert(bookingSiteRoomTypes).values({
      organizationId,
      propertyId,
      roomTypeId: type.id,
      description: TEXTS[type.code] ?? '',
    })
  }
  if (context.withPhotos) await seedPhotos(tx, { organizationId, propertyId }, files)
  await tx
    .update(ratePlans)
    .set({ onBookingSite: false })
    .where(and(eq(ratePlans.propertyId, propertyId), notInArray(ratePlans.code, ON_SITE)))
  await recordAudit(tx, context.actor, {
    action: 'booking_site.settings_changed',
    entityType: 'booking_site',
    entityId: site?.id ?? null,
    propertyId,
    businessDate: context.businessDate,
    before: { on: false },
    after: { on: true, slug, plansOnSite: ON_SITE },
  })
}

export async function seedBookingSite(
  tx: Tx,
  context: Context,
): Promise<{ lines: string[]; files: SitePhotoFile[] }> {
  const files: SitePhotoFile[] = []
  const viSlug = demoSiteSlug(context.groupSlug, 'vi')
  await seedHotel(tx, context, context.hotels.vi, viSlug, files)
  await seedHotel(
    tx,
    context,
    context.hotels.ikeja,
    demoSiteSlug(context.groupSlug, 'ikeja'),
    files,
  )

  const loaded = await loadSite(tx, viSlug, { allFeatures: true })
  if (!loaded) throw new Error('The demo booking site should be on')
  const types = await tx
    .select({ id: roomTypes.id, code: roomTypes.code })
    .from(roomTypes)
    .where(eq(roomTypes.propertyId, context.hotels.vi))
  const [bar] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, context.hotels.vi), eq(ratePlans.code, 'BAR')))
  if (!bar) throw new Error('The demo booking needs Best available')
  // A Deluxe King if one is free in the week after the business date, else the first type free:
  // the demo's other bookings fill some nights.
  const order = ['DLK', 'STQ', 'EXK', 'JRS']
  const tries = [4, 3, 5, 6, 7].flatMap((days) =>
    order.flatMap((code) => {
      const type = types.find((t) => t.code === code)
      return type ? [{ days, roomTypeId: type.id }] : []
    }),
  )
  let reservationId: string | null = null
  for (const attempt of tries) {
    const arrival = addDays(context.businessDate, attempt.days)
    try {
      reservationId = await tx.transaction((savepoint) =>
        bookOnSiteInTx(
          savepoint,
          loaded,
          {
            idempotencyKey: newId(),
            roomTypeId: attempt.roomTypeId,
            ratePlanId: bar.id,
            arrival,
            departure: addDays(arrival, 2),
            adults: 2,
            children: 0,
            rooms: 1,
            firstName: 'Ada',
            lastName: 'Okafor',
            phone: '+2348095521184',
            email: 'ada.okafor@example.com',
            arrivalTime: '15:00',
            note: 'Celebrating an anniversary. A quiet room, please.',
          },
          'demo-seed',
        ),
      )
      break
    } catch (error) {
      if ((error as { data?: { code?: string } }).data?.code !== 'SOLD_OUT') throw error
    }
  }
  if (!reservationId) throw new Error('No room free for the demo site booking')
  const [booking] = await tx
    .select({ token: siteBookings.manageToken })
    .from(siteBookings)
    .where(eq(siteBookings.reservationId, reservationId))
  return {
    lines: [
      `Booking site: /book/${viSlug} (and /book/${demoSiteSlug(context.groupSlug, 'ikeja')}); Ada Okafor's booking from the site, manage it at ${manageBookingPath(booking?.token ?? '')}`,
    ],
    files,
  }
}

export async function writeSitePhotos(
  storage: StorageProvider | undefined,
  files: readonly SitePhotoFile[],
): Promise<void> {
  if (!storage) return
  for (const file of files) await storage.put(file.key, file.bytes, 'image/jpeg')
}
