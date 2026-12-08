// GET /api/guest-menu/:slug (brick 2b): the guest's menu as JSON, no session. Cached for a minute
// (a price change or New link shows within that), never indexed, and limited per network address
// generously, since a full restaurant can share one Wi-Fi address. Every reason there's no menu gets
// the same 404, so the answer never says whether a link once existed.
import { MENU_PHOTO_MAX_BYTES, MENU_PHOTO_NAME } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { posItemPhotos, posItemPrices, posItems, posOutlets } from '../db/schema/pos.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { clientAddress, type RateLimiter } from '../rate-limit.ts'
import { loadFeatures } from '../tenancy/access.ts'
import { readGuestMenu } from './guest-menu.ts'

export const GUEST_MENU_CACHE = 'public, max-age=60'
export const GUEST_MENU_MISSING = "This menu isn't available."

type Deps = {
  db: Database
  limiter: RateLimiter
  allFeatures?: boolean | undefined
  storage?: StorageProvider | undefined
}

export async function guestMenuResponse(
  deps: Deps,
  slug: string,
  headers: Headers,
): Promise<Response> {
  const quiet = { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' }
  // Per network address as Caddy reports it in X-Forwarded-For (deploy/Caddyfile, reverse_proxy sets
  // it); without a proxy in front every caller would share one limit.
  try {
    deps.limiter.take(`guest-menu:${clientAddress(headers)}`, 240, 60)
  } catch {
    return Response.json(
      { message: 'Too many tries. Wait a minute, then try again.' },
      { status: 429, headers: { ...quiet, 'retry-after': '60' } },
    )
  }
  const menu = await readGuestMenu(deps.db, slug, { allFeatures: deps.allFeatures ?? false })
  if (!menu) return Response.json({ message: GUEST_MENU_MISSING }, { status: 404, headers: quiet })
  return Response.json(menu, {
    headers: { 'x-robots-tag': 'noindex', 'cache-control': GUEST_MENU_CACHE },
  })
}

// GET /api/guest-menu/photos/:name (brick 2c): a dish's photo, as the booking site serves its own,
// but only while a live item uses it and that item is sold at an outlet whose guest menu is on (and
// the group has restaurant_pos), so a
// removed, replaced or archived dish's photo, or one on a menu switched off, isn't public. Cached an
// hour (a removed photo is gone from caches by then); a missing one five minutes. Its own, larger
// limit: a full restaurant on one Wi-Fi address loads a dozen photos a guest.
export const MENU_PHOTO_CACHE = 'public, max-age=3600'

export async function guestMenuPhotoResponse(
  deps: Deps,
  name: string,
  headers: Headers,
): Promise<Response> {
  try {
    deps.limiter.take(`guest-menu-photo:${clientAddress(headers)}`, 1200, 60)
  } catch {
    return Response.json(
      { message: 'Too many tries. Wait a minute, then try again.' },
      { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': '60' } },
    )
  }
  const missing = () =>
    new Response(null, {
      status: 404,
      headers: { 'x-robots-tag': 'noindex', 'cache-control': 'public, max-age=300' },
    })
  if (!MENU_PHOTO_NAME.test(name) || !deps.storage) return missing()
  const [photo] = await deps.db
    .select({
      storageKey: posItemPhotos.storageKey,
      contentType: posItemPhotos.contentType,
      organizationId: posItemPhotos.organizationId,
    })
    .from(posItemPhotos)
    .innerJoin(
      posItems,
      and(
        eq(posItems.organizationId, posItemPhotos.organizationId),
        eq(posItems.propertyId, posItemPhotos.propertyId),
        eq(posItems.photo, posItemPhotos.name),
        isNull(posItems.archivedAt),
      ),
    )
    .innerJoin(posItemPrices, eq(posItemPrices.itemId, posItems.id))
    .innerJoin(
      posOutlets,
      and(
        eq(posOutlets.id, posItemPrices.outletId),
        eq(posOutlets.organizationId, posItems.organizationId),
        eq(posOutlets.guestMenuOn, true),
        isNull(posOutlets.archivedAt),
      ),
    )
    .where(eq(posItemPhotos.name, name))
    .limit(1)
  if (!photo) return missing()
  // The group's restaurant_pos switch off hides its menus, and so their photos.
  const features = await loadFeatures(deps.db, photo.organizationId, deps.allFeatures ?? false)
  if (!features.includes('restaurant_pos')) return missing()
  const stored = await deps.storage.read(photo.storageKey, MENU_PHOTO_MAX_BYTES)
  if (stored.status !== 'found') return missing()
  return new Response(stored.bytes, {
    headers: {
      'content-type': photo.contentType,
      'cache-control': MENU_PHOTO_CACHE,
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
    },
  })
}
