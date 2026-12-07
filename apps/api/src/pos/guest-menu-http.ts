// GET /api/guest-menu/:slug (brick 2b): the guest's menu as JSON, no session. Cached for a minute
// (a price change or New link shows within that), never indexed, and limited per network address
// generously, since a full restaurant can share one Wi-Fi address. Every reason there's no menu gets
// the same 404, so the answer never says whether a link once existed.
import type { Database } from '../db/client.ts'
import { clientAddress, type RateLimiter } from '../rate-limit.ts'
import { readGuestMenu } from './guest-menu.ts'

export const GUEST_MENU_CACHE = 'public, max-age=60'
export const GUEST_MENU_MISSING = "This menu isn't available."

type Deps = { db: Database; limiter: RateLimiter; allFeatures?: boolean | undefined }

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
