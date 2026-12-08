// POST /webhooks/channels/:token (Stage 4 brick 5, spec: "Organization isolation"), outside /rpc: no
// session. The URL's secret picks the hotel's connection (its SHA-256 is the lookup), so the group
// and hotel never come from the body. Channex's booking event only names a revision: it is a cue to
// pull, so the hotel's ingest job is queued and Channex gets 200 at once; the revisions themselves
// are stored raw when pulled. Anything else gets 200 and changes nothing; an unknown secret 404.
import { eq } from 'drizzle-orm'
import type { Context } from 'hono'
import { type ChannelDeps, providerOf } from '../../channels/context.ts'
import { pullHotel } from '../../channels/ingest/pull.ts'
import { channelConnections } from '../../db/schema/channels.ts'
import { reportError } from '../../observability/errors.ts'
import { logger } from '../../observability/log.ts'
import { tokenHash } from '../../paystack/secrets.ts'
import type { RateLimiter } from '../../rate-limit.ts'

// Calls a hotel's webhook may make a minute before it is answered 429 (Channex retries those later;
// the 5-minute pull brings the bookings in regardless).
const CALLS_PER_MINUTE = 120

export function channelWebhook(deps: ChannelDeps & { limiter?: RateLimiter | undefined }) {
  return async (c: Context) => {
    const token = c.req.param('token') ?? ''
    const [connection] = token
      ? await deps.db
          .select()
          .from(channelConnections)
          .where(eq(channelConnections.webhookTokenHash, tokenHash(token)))
      : []
    if (!connection?.connected) return c.json({ ok: false }, 404)
    try {
      deps.limiter?.take(`channel-webhook:${connection.id}`, CALLS_PER_MINUTE, 60)
    } catch {
      return c.json({ ok: false }, 429)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      logger.warn({ connectionId: connection.id }, 'Channel webhook body unreadable')
      return c.json({ ok: false }, 400)
    }
    const notice = providerOf(deps.channels, connection.provider).parseWebhook(body)
    if (notice.kind !== 'booking') return c.json({ ok: true }, 200)
    const propertyId = connection.propertyId
    if (deps.queue) {
      await deps.queue.send('channels.ingest', { propertyId })
    } else {
      // No job queue (tests, a process without jobs): pulled after the reply.
      setImmediate(() => {
        pullHotel(deps, propertyId).catch((error: unknown) =>
          reportError(error, 'channels.webhook'),
        )
      })
    }
    return c.json({ ok: true }, 200)
  }
}
