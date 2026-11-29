// POST /webhooks/paystack/:token (spec: "Recording a payment"), outside /rpc: no session, the raw
// body (up to 1 MB) read before any parsing. The URL's token picks the connection (and so the key)
// before the signature is checked, so one company's URL never accepts another's events; the
// organization comes from the token, never the payload. A valid event is stored and handed to the
// `paystack.event` job, and Paystack gets 200 at once; a duplicate gets 200 and changes nothing.
// Bad signatures are logged with the connection id only (no actor, so not audit events).
import { eq } from 'drizzle-orm'
import type { Context } from 'hono'
import { paymentProviderConnections } from '../../db/schema/paystack.ts'
import { reportError } from '../../observability/errors.ts'
import { logger } from '../../observability/log.ts'
import type { PaystackDeps } from '../../paystack/context.ts'
import { processEvent, RetryLater, storeEvent, UnreadableEvent } from '../../paystack/events.ts'
import { openSecret, tokenHash } from '../../paystack/secrets.ts'
import { clientAddress } from '../../rate-limit.ts'
import { signatureMatches } from './mapping.ts'

// For Sentry alerting: how many signatures failed since start.
export const webhookFailures = { signature: 0 }

export function paystackWebhook(deps: PaystackDeps) {
  return async (c: Context) => {
    const token = c.req.param('token') ?? ''
    const [connection] = await deps.db
      .select()
      .from(paymentProviderConnections)
      .where(eq(paymentProviderConnections.webhookTokenHash, tokenHash(token)))
    if (connection?.provider !== 'paystack') return c.json({ ok: false }, 404)
    const allowed = deps.payments.webhookIps
    if (allowed?.length && !allowed.includes(clientAddress(c.req.raw.headers))) {
      logger.warn({ connectionId: connection.id }, 'Paystack webhook from an unlisted address')
      return c.json({ ok: false }, 401)
    }
    const raw = await c.req.text()
    const signature = c.req.header('x-paystack-signature') ?? ''
    const keys = [connection.secretKeySealed]
    if (
      connection.previousKeySealed &&
      connection.previousKeyUntil &&
      connection.previousKeyUntil > new Date()
    ) {
      keys.push(connection.previousKeySealed)
    }
    const valid = signature && keys.some((key) => signatureMatches(raw, signature, openSecret(key)))
    if (!valid) {
      webhookFailures.signature++
      logger.warn({ connectionId: connection.id }, 'Paystack webhook signature failed')
      return c.json({ ok: false }, 401)
    }
    let stored: Awaited<ReturnType<typeof storeEvent>>
    try {
      stored = await storeEvent(deps, connection, raw)
    } catch (error) {
      if (error instanceof UnreadableEvent) return c.json({ ok: false }, 400)
      // Our side failed: Paystack retries on a 5xx, and the error is reported.
      reportError(error, 'paystack.webhook')
      return c.json({ ok: false }, 500)
    }
    // A new event, or a duplicate whose first copy was never worked (its job was lost): work it.
    if (!stored.processed) {
      const eventId = stored.id
      if (deps.payments.queue) {
        await deps.payments.queue.send('paystack.event', { eventId })
      } else {
        // No job queue (tests, a process without jobs): worked after the reply.
        setImmediate(() => {
          processEvent(deps, eventId).catch((error: unknown) => {
            if (!(error instanceof RetryLater)) logger.warn({ err: error }, 'Paystack event failed')
          })
        })
      }
    }
    return c.json({ ok: true }, 200)
  }
}
