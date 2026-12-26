// The booking site's public API (Stage 4 brick 1), no session: the slug or the manage token is the
// only key. JSON in and out, never indexed, never cached except the photos (their names are random
// and never reused, so they're kept a year). Limited per network address as Caddy reports it.

import { ORPCError } from '@orpc/server'
import { SITE_OFF, SITE_PHOTO_MAX_BYTES, SITE_PHOTO_NAME, TRANSFER_HOLD_RULES } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Database } from '../db/client.ts'
import { bookingSitePhotos } from '../db/schema/booking-site.ts'
import { taxesSetUp } from '../finance/taxes.ts'
import { nudgeSender } from '../guest-messages/context.ts'
import { reportError } from '../observability/errors.ts'
import type { PaymentSettings } from '../paystack/context.ts'
import type { EmailProvider } from '../providers/email.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { clientAddress, type RateLimiter } from '../rate-limit.ts'
import { loadSite, siteHotelView } from './access.ts'
import { siteCalendar } from './calendar.ts'
import { confirmSiteBooking, type SiteDeps } from './confirm.ts'
import { SiteProblem, siteNotOpen, siteOff } from './errors.ts'
import {
  cancelSiteBooking,
  checkSiteBooking,
  demoPaySite,
  readSiteBooking,
  retrySitePayment,
  siteGuestComing,
  siteSaidPaid,
} from './manage.ts'
import { cancelRulesFor } from './reserve.ts'
import { siteRooms } from './rooms.ts'

type Deps = {
  db: Database
  limiter: RateLimiter
  storage?: StorageProvider | undefined
  allFeatures?: boolean | undefined
  // Stage 4 brick 2: Paystack for the site's payments (the company's own connection).
  email?: EmailProvider | undefined
  webOrigin?: string | undefined
  payments?: PaymentSettings | undefined
}

const QUIET = { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' }

// Reads: a hotel's whole lobby can share one Wi-Fi address. Confirm and cancel: a few a minute.
// "I've paid" (decision 0055): a few an hour per address, besides the service's own two-minute gap.
const LIMITS = {
  read: [120, 60],
  write: [10, 600],
  paid: [TRANSFER_HOLD_RULES.saidPaidPerHour, 3600],
} as const

function limited(deps: Deps, c: Context, kind: keyof typeof LIMITS): Response | null {
  const [max, seconds] = LIMITS[kind]
  try {
    deps.limiter.take(`book-${kind}:${clientAddress(c.req.raw.headers)}`, max, seconds)
    return null
  } catch {
    return Response.json(
      { message: 'Too many tries. Wait a minute, then try again.', code: 'RATE_LIMITED' },
      { status: 429, headers: { ...QUIET, 'retry-after': String(seconds) } },
    )
  }
}

export async function answer(work: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await work(), { headers: QUIET })
  } catch (error) {
    if (error instanceof SiteProblem) {
      return Response.json(
        { message: error.message, code: error.code, ...error.extra },
        { status: error.status, headers: QUIET },
      )
    }
    // A hotel whose taxes aren't set up can't price a stay (owner, 26 Dec 2026): guests read that the
    // site isn't taking bookings, as when it is off, not "something went wrong".
    if (error instanceof ORPCError && error.data?.code === 'TAXES_NOT_SET_UP') {
      return Response.json(
        { message: SITE_OFF, code: 'SITE_NOT_READY' },
        { status: 409, headers: QUIET },
      )
    }
    reportError(error, 'booking-site')
    return Response.json(
      { message: 'Something went wrong on our side. Try again in a moment.', code: 'FAILED' },
      { status: 500, headers: QUIET },
    )
  }
}

async function readBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    return null
  }
}

export function bookingSiteRoutes(deps: Deps) {
  const app = new Hono()
  const options = { allFeatures: deps.allFeatures ?? false }
  const siteDeps: SiteDeps = {
    db: deps.db,
    paystack:
      deps.payments && deps.email
        ? {
            db: deps.db,
            email: deps.email,
            webOrigin: deps.webOrigin ?? '',
            payments: deps.payments,
          }
        : null,
  }
  const token = (c: Context) => c.req.param('token') ?? ''
  const site = async (slug: string) => {
    const loaded = await loadSite(deps.db, slug, options)
    if (!loaded) throw siteOff()
    return loaded
  }
  // What prices a stay: refused in plain words while the hotel's taxes aren't set up.
  const openSite = async (slug: string) => {
    const loaded = await site(slug)
    if (!(await taxesSetUp(deps.db, loaded.hotel))) throw siteNotOpen()
    return loaded
  }
  app.use(
    '*',
    bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ message: 'Too large' }, 413) }),
  )

  // Photos first: their names never collide with a slug or a token's route.
  app.get('/photos/:name', async (c) => {
    const busy = limited(deps, c, 'read')
    if (busy) return busy
    const name = c.req.param('name')
    // A name that isn't there never will be (names are random and never reused): cached a day.
    const missing = () =>
      new Response(null, {
        status: 404,
        headers: { 'x-robots-tag': 'noindex', 'cache-control': 'public, max-age=86400' },
      })
    if (!SITE_PHOTO_NAME.test(name) || !deps.storage) return missing()
    const [photo] = await deps.db
      .select({
        storageKey: bookingSitePhotos.storageKey,
        contentType: bookingSitePhotos.contentType,
      })
      .from(bookingSitePhotos)
      .where(eq(bookingSitePhotos.name, name))
    if (!photo) return missing()
    const stored = await deps.storage.read(photo.storageKey, SITE_PHOTO_MAX_BYTES)
    if (stored.status !== 'found') return missing()
    return new Response(stored.bytes, {
      headers: {
        'content-type': photo.contentType,
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      },
    })
  })

  app.get(
    '/manage/:token',
    (c) =>
      limited(deps, c, 'read') ??
      answer(() => readSiteBooking(deps.db, { token: c.req.param('token') }, options)),
  )
  app.post(
    '/manage/:token/cancel',
    (c) =>
      limited(deps, c, 'write') ??
      answer(async () => cancelSiteBooking(deps.db, token(c), await readBody(c), options)),
  )
  // Paystack's callback page asks here (and polls while it waits): Verify, then the booking.
  app.post(
    '/manage/:token/check',
    (c) => limited(deps, c, 'read') ?? answer(() => checkSiteBooking(siteDeps, token(c), options)),
  )
  app.post(
    '/manage/:token/pay',
    (c) => limited(deps, c, 'write') ?? answer(() => retrySitePayment(siteDeps, token(c), options)),
  )
  // Decision 0055: "I've paid" on a booking awaiting a transfer tells the desk.
  app.post(
    '/manage/:token/paid',
    (c) => limited(deps, c, 'paid') ?? answer(() => siteSaidPaid(deps.db, token(c), options)),
  )
  // Decision 0056: "I'm still coming" on a room reserved free.
  app.post(
    '/manage/:token/coming',
    (c) =>
      limited(deps, c, 'write') ??
      answer(async () => siteGuestComing(deps.db, token(c), await readBody(c), options)),
  )
  // Demo Paystack only (local servers): the booking's page plays Paystack's checkout.
  app.post(
    '/manage/:token/demo-pay',
    (c) => limited(deps, c, 'write') ?? answer(() => demoPaySite(siteDeps, token(c), options)),
  )
  app.get(
    '/:slug',
    (c) =>
      limited(deps, c, 'read') ??
      answer(async () => {
        const loaded = await site(c.req.param('slug'))
        const words = await cancelRulesFor(deps.db, loaded, Boolean(siteDeps.paystack))
        return {
          ...siteHotelView(loaded),
          cancellationText: words,
          open: await taxesSetUp(deps.db, loaded.hotel),
        }
      }),
  )
  app.get(
    '/:slug/calendar',
    (c) =>
      limited(deps, c, 'read') ??
      answer(async () =>
        siteCalendar(siteDeps, await openSite(c.req.param('slug')), c.req.query()),
      ),
  )
  app.get(
    '/:slug/rooms',
    (c) =>
      limited(deps, c, 'read') ??
      answer(async () => siteRooms(siteDeps, await openSite(c.req.param('slug')), c.req.query())),
  )
  app.post('/:slug/confirm', async (c) => {
    const refused = limited(deps, c, 'write')
    if (refused) return refused
    const body = await readBody(c)
    return answer(async () => {
      const confirmed = await confirmSiteBooking(
        siteDeps,
        await openSite(c.req.param('slug')),
        body,
        clientAddress(c.req.raw.headers),
      )
      // Stage 4 brick 3: its confirmation (queued with the booking) leaves now, not next minute.
      nudgeSender(deps.payments?.queue)
      return confirmed
    })
  })
  return app
}
