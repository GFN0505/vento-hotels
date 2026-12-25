// The demo's booking sites (spec: docs/specs/stage-4-booking-site.md, "Demo seed"): Kora Victoria
// Island and Kora Ikeja on, with a cover photo and two lines per room type, Best available and Bed &
// breakfast on the site (the others off), and one site booking at Victoria Island: Ada Okafor, two
// nights, arriving four days after the seed's business date, with her manage link printed.
import { randomBytes } from 'node:crypto'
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
import { pngFromPixels } from '../storage/png.ts'

const TEXTS: Record<string, string> = {
  STQ: '24 m² · queen bed · work desk · rain shower. Quiet rooms on the garden side.',
  DLK: '32 m² · king bed · city view · rain shower. Our most booked room.',
  EXK: '40 m² · king bed · lounge access · ocean view. Space to work and unwind.',
  JRS: '55 m² · separate living room · bathtub · sleeps 3. For longer stays and families.',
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

type Rgb = [number, number, number]

// A soft vertical blend, the demo's stand-in for a hotel photo (the hotel adds its own).
function photo(width: number, height: number, top: Rgb, bottom: Rgb): Uint8Array {
  return pngFromPixels(width, height, (_x, y) => {
    const t = y / height
    return top.map((c, i) => Math.round(c + ((bottom[i] ?? c) - c) * t)) as Rgb
  })
}

const PALETTES: Rgb[][] = [
  [
    [31, 92, 102],
    [214, 179, 120],
  ],
  [
    [64, 112, 160],
    [236, 210, 170],
  ],
  [
    [92, 70, 120],
    [230, 180, 150],
  ],
  [
    [40, 90, 70],
    [210, 200, 160],
  ],
  [
    [120, 72, 52],
    [240, 214, 180],
  ],
]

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

// One hotel's site: on, a photo and two lines per room type, Best available and Bed & breakfast.
export async function seedHotel(
  tx: Tx,
  context: Pick<Context, 'organizationId' | 'businessDate' | 'actor' | 'withPhotos'>,
  propertyId: string,
  slug: string,
  files: SitePhotoFile[],
) {
  const { organizationId } = context
  const addPhoto = async (palette: number) => {
    if (!context.withPhotos) return null
    const name = `${randomBytes(12).toString('base64url')}.png`
    const key = `booking-site/${organizationId}/${propertyId}/${name}`
    const [top, bottom] = PALETTES[palette % PALETTES.length] ?? []
    if (!top || !bottom) return null
    files.push({ key, bytes: photo(480, 270, top, bottom) })
    await tx.insert(bookingSitePhotos).values({
      organizationId,
      propertyId,
      name,
      storageKey: key,
      contentType: 'image/png',
    })
    return name
  }
  const [site] = await tx
    .insert(bookingSites)
    .values({
      organizationId,
      propertyId,
      on: true,
      slug,
      cancellationText:
        'Free cancellation up to 48 hours before arrival. After that, the first night is charged.',
      phone: PHONE,
      whatsapp: PHONE,
      coverPhoto: await addPhoto(0),
    })
    .returning()
  const types = await tx
    .select({ id: roomTypes.id, code: roomTypes.code })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, propertyId), isNull(roomTypes.archivedAt)))
  for (const [index, type] of types.entries()) {
    await tx.insert(bookingSiteRoomTypes).values({
      organizationId,
      propertyId,
      roomTypeId: type.id,
      description: TEXTS[type.code] ?? '',
      photo: await addPhoto(index + 1),
    })
  }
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
  for (const file of files) await storage.put(file.key, file.bytes, 'image/png')
}
