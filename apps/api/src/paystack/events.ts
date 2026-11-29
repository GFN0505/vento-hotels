// Events from Paystack (spec: "Recording a payment"). The webhook stores each signed event first
// (raw, unique per connection, type and Paystack transaction id, so a duplicate is a no-op) and the
// `paystack.event` job works it: a charge.success with one of our references goes through
// recordProviderPayment (which calls Verify; the body's amount is never used); anything else is
// kept and marked not ours or ignored. Metadata naming another group is refused, never posted.
import { REQUEST_REFERENCE } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { isUniqueViolation } from '../db/errors.ts'
import {
  type ConnectionRow,
  paymentProviderConnections,
  paymentRequests,
  providerEvents,
} from '../db/schema/paystack.ts'
import { logger } from '../observability/log.ts'
import type { PaystackDeps } from './context.ts'
import { recordProviderPayment } from './record.ts'

const bodySchema = z.object({
  event: z.string(),
  data: z
    .object({
      id: z.union([z.number(), z.string()]).optional(),
      reference: z.string().optional(),
      metadata: z.unknown().optional(),
    })
    .passthrough(),
})

// How long an event for a request we can't find yet is retried before it's stored with an error.
const OUT_OF_ORDER_MS = 10 * 60 * 1000

export class RetryLater extends Error {}

// A body that isn't Paystack's JSON: the webhook answers 400, and nothing is stored.
export class UnreadableEvent extends Error {}

// The webhook's write: the event row (`fresh` false for a duplicate, with `processed` saying whether
// the first one was worked). Never posts anything itself.
export async function storeEvent(
  deps: Pick<PaystackDeps, 'db'>,
  connection: ConnectionRow,
  rawBody: string,
): Promise<{ id: string; fresh: boolean; processed: boolean }> {
  let json: unknown
  try {
    json = JSON.parse(rawBody)
  } catch {
    throw new UnreadableEvent('not JSON')
  }
  const parsed = bodySchema.safeParse(json)
  if (!parsed.success) throw new UnreadableEvent('not an event')
  const { event, data } = parsed.data
  const key = String(data.id ?? data.reference ?? 'none')
  try {
    const [row] = await deps.db
      .insert(providerEvents)
      .values({
        organizationId: connection.organizationId,
        connectionId: connection.id,
        provider: connection.provider,
        type: event,
        providerEventKey: key,
        reference: data.reference ?? null,
        rawBody: json,
      })
      .returning({ id: providerEvents.id })
    await deps.db
      .update(paymentProviderConnections)
      .set({ lastEventAt: new Date() })
      .where(eq(paymentProviderConnections.id, connection.id))
    if (!row) throw new Error('provider event not stored')
    return { id: row.id, fresh: true, processed: false }
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    const [first] = await deps.db
      .select({ id: providerEvents.id, processedAt: providerEvents.processedAt })
      .from(providerEvents)
      .where(
        and(
          eq(providerEvents.connectionId, connection.id),
          eq(providerEvents.type, event),
          eq(providerEvents.providerEventKey, key),
        ),
      )
    if (!first) throw error
    return { id: first.id, fresh: false, processed: first.processedAt !== null }
  }
}

async function finish(
  deps: PaystackDeps,
  id: string,
  outcome: 'recorded' | 'duplicate' | 'not_ours' | 'ignored' | 'error',
  error: string | null = null,
) {
  await deps.db
    .update(providerEvents)
    .set({
      outcome,
      error,
      processedAt: new Date(),
      attempts: sql`${providerEvents.attempts} + 1`,
    })
    .where(eq(providerEvents.id, id))
}

export async function processEvent(deps: PaystackDeps, eventId: string): Promise<void> {
  const [event] = await deps.db.select().from(providerEvents).where(eq(providerEvents.id, eventId))
  if (!event || event.processedAt) return
  const parsed = bodySchema.safeParse(event.rawBody)
  if (!parsed.success) return finish(deps, event.id, 'error', 'unreadable')
  if (parsed.data.event !== 'charge.success') return finish(deps, event.id, 'ignored')
  const reference = parsed.data.data.reference ?? ''
  // A charge from the hotel's own website or another app on the same Paystack account.
  if (!REQUEST_REFERENCE.test(reference)) return finish(deps, event.id, 'not_ours')
  const meta = z
    .object({ organizationId: z.string().optional() })
    .safeParse(parsed.data.data.metadata ?? {})
  if (
    meta.success &&
    meta.data.organizationId &&
    meta.data.organizationId !== event.organizationId
  ) {
    logger.warn({ connectionId: event.connectionId }, 'Paystack event metadata_mismatch')
    return finish(deps, event.id, 'error', 'metadata_mismatch')
  }
  const [request] = await deps.db
    .select({ id: paymentRequests.id, status: paymentRequests.status })
    .from(paymentRequests)
    .where(
      and(
        eq(paymentRequests.reference, reference),
        eq(paymentRequests.organizationId, event.organizationId),
        eq(paymentRequests.connectionId, event.connectionId),
      ),
    )
  if (!request) {
    if (Date.now() - event.receivedAt.getTime() < OUT_OF_ORDER_MS) {
      await deps.db
        .update(providerEvents)
        .set({ attempts: sql`${providerEvents.attempts} + 1` })
        .where(eq(providerEvents.id, event.id))
      throw new RetryLater('request not found yet')
    }
    return finish(deps, event.id, 'error', 'no_request')
  }
  const outcome = await recordProviderPayment(deps, request.id)
  if (outcome === 'recorded' || outcome === 'duplicate') return finish(deps, event.id, outcome)
  if (outcome === 'mismatch') return finish(deps, event.id, 'error', 'verify_mismatch')
  // Verify doesn't say success yet: retried by the job, and the server's checks carry on.
  throw new RetryLater('verify not successful yet')
}
