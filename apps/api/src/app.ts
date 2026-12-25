// The HTTP app: /health for monitors, /api/auth/* for sign-in (Better Auth), /rpc for the typed API.

import { ORPCError } from '@orpc/server'
import { RPCHandler } from '@orpc/server/fetch'
import { ResponseHeadersPlugin } from '@orpc/server/plugins'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { type AdminDeps, adminRouter } from './admin/router.ts'
import { bookingSiteRoutes } from './booking-site/http.ts'
import { blankCardsResponse } from './documents/blank-cards.ts'
import {
  creditNoteResponse,
  invoiceResponse,
  statementResponse,
} from './documents/city-ledger-links.ts'
import { registrationCardResponse } from './documents/service.ts'
import { instagramWebhook } from './guest-messages/instagram-webhook.ts'
import { optOutPage, optOutSubmit } from './guest-messages/opt-out-http.ts'
import {
  resendWebhook,
  termiiWebhook,
  whatsappVerify,
  whatsappWebhook,
  zeptomailWebhook,
} from './guest-messages/webhooks.ts'
import { sameOriginOnly } from './http/same-origin.ts'
import { channelWebhook } from './integrations/channels/webhook.ts'
import { paystackWebhook } from './integrations/paystack/webhook.ts'
import { reportError } from './observability/errors.ts'
import { requestLog } from './observability/request-log.ts'
import { guestMenuPhotoResponse, guestMenuResponse } from './pos/guest-menu-http.ts'
import { purchaseOrderResponse } from './purchase-orders/send.ts'
import { type AppDeps, router } from './router.ts'

// `admin` (decision 0050): the Vento admin's sign-in and procedures, on their own paths. Left out,
// those paths don't exist.
export function createApp(deps: AppDeps & { admin?: AdminDeps | undefined }) {
  const app = new Hono()
  app.use(requestLog())
  // Anything unexpected: reported with the request id, and a plain answer with no details.
  app.onError((error, c) => {
    reportError(error, 'http')
    return c.json({ message: 'Something went wrong on our side. Try again in a moment.' }, 500)
  })
  // ResponseHeadersPlugin lets a procedure set a cookie (the device cookie, decision 0022).
  const rpc = new RPCHandler(router, {
    plugins: [new ResponseHeadersPlugin()],
    // Errors a procedure didn't mean to send (not "not allowed" or "not found") are reported.
    clientInterceptors: [
      async ({ next }) => {
        try {
          return await next()
        } catch (error) {
          if (!(error instanceof ORPCError) || error.status >= 500) reportError(error, 'rpc')
          throw error
        }
      },
    ],
  })

  // 200 when the database and storage are reachable, 503 otherwise. Never includes credentials.
  app.get('/health', async (c) => {
    const health = await deps.checkHealth()
    return c.json(health, health.status === 'ok' ? 200 : 503)
  })

  app.on(['GET', 'POST'], '/api/auth/*', (c) => deps.auth.handler(c.req.raw))

  // The Vento admin (decision 0050): its own sign-in and its own router, never the hotel one. In
  // production Caddy routes these paths only on the admin host.
  const admin = deps.admin
  if (admin) {
    app.on(['GET', 'POST'], '/api/admin-auth/*', (c) => admin.auth.handler(c.req.raw))
    const adminRpc = new RPCHandler(adminRouter, {
      clientInterceptors: [
        async ({ next }) => {
          try {
            return await next()
          } catch (error) {
            if (!(error instanceof ORPCError) || error.status >= 500)
              reportError(error, 'admin-rpc')
            throw error
          }
        },
      ],
    })
    // Only the admin's own page may call it, and only with JSON (http/same-origin.ts).
    app.use('/admin-rpc/*', sameOriginOnly(admin.origin))
    app.use('/admin-rpc/*', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({}, 413) }))
    app.use('/admin-rpc/*', async (c, next) => {
      const { matched, response } = await adminRpc.handle(c.req.raw, {
        prefix: '/admin-rpc',
        context: { ...admin, headers: c.req.raw.headers },
      })
      if (matched) return c.newResponse(response.body, response)
      await next()
    })
  }

  // The registration card PDF behind its 5-minute signed link (no session needed: the link is the
  // permission, bound to the group, hotel and stay).
  app.get('/api/files/registration-card', (c) =>
    registrationCardResponse(deps.db, deps.cardSecret, c.req.query('t')),
  )
  // Blank registration cards for the paper-first desk, the same way (documents/blank-cards.ts).
  app.get('/api/files/blank-registration-cards', (c) =>
    blankCardsResponse(deps.db, deps.storage, deps.cardSecret, c.req.query('t')),
  )
  // The city ledger's invoice and statement PDFs, the same way (documents/city-ledger-links.ts).
  app.get('/api/files/invoice', (c) => invoiceResponse(deps.db, deps.cardSecret, c.req.query('t')))
  app.get('/api/files/statement', (c) =>
    statementResponse(deps.db, deps.cardSecret, c.req.query('t')),
  )
  app.get('/api/files/credit-note', (c) =>
    creditNoteResponse(deps.db, deps.cardSecret, c.req.query('t')),
  )
  // Stage 5 brick 10: a purchase order's A4, for Print and the supplier's copy.
  app.get('/api/files/purchase-order', (c) =>
    purchaseOrderResponse(deps.db, deps.cardSecret, c.req.query('t')),
  )

  // The menu on guests' phones (Stage 3 brick 2b): no session, the link's slug is the only key.
  // Its dishes' photos (brick 2c): the random name is the only key.
  app.get('/api/guest-menu/photos/:name', (c) =>
    guestMenuPhotoResponse(deps, c.req.param('name'), c.req.raw.headers),
  )
  app.get('/api/guest-menu/:slug', (c) =>
    guestMenuResponse(deps, c.req.param('slug'), c.req.raw.headers),
  )

  // The booking site (Stage 4 brick 1): no session, the slug or the manage token is the only key.
  app.route('/api/book', bookingSiteRoutes(deps))

  // Paystack's events (brick 11b): no session, the raw body, the URL's token picks the connection.
  app.post(
    '/webhooks/paystack/:token',
    bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json({ ok: false }, 413) }),
    paystackWebhook({
      db: deps.db,
      email: deps.email,
      webOrigin: deps.webOrigin,
      payments: deps.payments,
    }),
  )

  // Bookings from channels (Stage 4 brick 5): the URL's secret picks the hotel's connection.
  app.post(
    '/webhooks/channels/:token',
    bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ ok: false }, 413) }),
    channelWebhook({
      db: deps.db,
      channels: deps.channels,
      queue: deps.payments.queue,
      limiter: deps.limiter,
    }),
  )

  // Guest messages (Stage 4 brick 3): delivery events from ZeptoMail (decision 0049), Resend, Termii and Meta, each checked
  // against its signature; and the review email's opt-out page (the signed link is the only key).
  const messageDeps = { db: deps.db, messages: deps.messages, queue: deps.payments.queue }
  const webhookLimit = bodyLimit({
    maxSize: 256 * 1024,
    onError: (c) => c.json({ ok: false }, 413),
  })
  app.post('/webhooks/messages/resend', webhookLimit, resendWebhook(messageDeps))
  app.post('/webhooks/messages/zeptomail', webhookLimit, zeptomailWebhook(messageDeps))
  app.post('/webhooks/messages/termii', webhookLimit, termiiWebhook(messageDeps))
  app.get('/webhooks/messages/whatsapp', whatsappVerify(messageDeps))
  app.post('/webhooks/messages/whatsapp', webhookLimit, whatsappWebhook(messageDeps))
  // Stage 4 brick 7: Instagram DMs, on the same Meta app (same verify token and app secret).
  app.get('/webhooks/messages/instagram', whatsappVerify(messageDeps))
  app.post('/webhooks/messages/instagram', webhookLimit, instagramWebhook(messageDeps))
  app.get('/api/messages/opt-out/:token', optOutPage(messageDeps))
  app.post('/api/messages/opt-out/:token', webhookLimit, optOutSubmit(messageDeps))

  // No API call needs more than this; bigger bodies are refused before any work is done. An ID
  // photo or scan (5 MB, base64) is the one exception.
  // Brick 11's statement files (5 MB, base64) are the others.
  const UPLOADS = new Set([
    '/rpc/registrations/uploadIdDocument',
    '/rpc/imports/statement/create',
    '/rpc/imports/statement/mapping',
    // The booking site's photos (Stage 4 brick 1), resized in the browser first.
    '/rpc/bookingSite/setPhoto',
  ])
  // A menu item's photo for the guests' menu (brick 2c): 1 MB, so about 1.4 MB as base64.
  const MENU_PHOTO = '/rpc/pos/setItemPhoto'
  for (const path of UPLOADS) {
    app.use(
      path,
      bodyLimit({
        maxSize: 7 * 1024 * 1024 + 64 * 1024,
        onError: (c) => c.json({ message: 'That file is over 5 MB.' }, 413),
      }),
    )
  }
  app.use(
    MENU_PHOTO,
    bodyLimit({
      maxSize: 1536 * 1024,
      onError: (c) => c.json({ message: 'Photos can be up to 1 MB.' }, 413),
    }),
  )
  // Only the hotel app's own pages may call it: JSON, or a file on an upload path.
  app.use('/rpc/*', sameOriginOnly(deps.webOrigin, { multipart: (path) => UPLOADS.has(path) }))
  app.use('/rpc/*', async (c, next) => {
    if (UPLOADS.has(c.req.path) || c.req.path === MENU_PHOTO) return next()
    return bodyLimit({
      maxSize: 1024 * 1024,
      onError: (ctx) => ctx.json({ message: 'That request is too large' }, 413),
    })(c, next)
  })
  app.use('/rpc/*', async (c, next) => {
    const { matched, response } = await rpc.handle(c.req.raw, {
      prefix: '/rpc',
      context: { ...deps, headers: c.req.raw.headers },
    })
    if (matched) return c.newResponse(response.body, response)
    await next()
  })

  return app
}
