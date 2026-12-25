// The server's own checks with Paystack (spec: "Server checks", "Expiry"): webhooks make a payment
// fast, these make it certain. A request is checked at about 1 minute, then every 2 minutes until
// 10 minutes after it expires (a stopped request too: a transfer before expiry still records);
// a waiting request is marked expired after one last Verify finds nothing. Check now asks once,
// at most every 15 seconds per request. `paystack.requests.check` runs this every minute.
import { INBOX_RULES, PAYSTACK_RULES, type PaymentRequestView } from '@vento/shared'
import { and, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import { paymentRequests } from '../db/schema/paystack.ts'
import { properties } from '../db/schema/tenancy.ts'
import { requireMoney } from '../folios/context.ts'
import { TAKE_ONLY } from '../folios/errors.ts'
import { logger } from '../observability/log.ts'
import { ProviderError } from '../providers/payments.ts'
import { paystackLapsed } from '../reservations/cover/lapsed.ts'
import type { Access } from '../tenancy/access.ts'
import type { PaystackDeps } from './context.ts'
import { checkTooSoon, unavailable } from './errors.ts'
import { type RecordOutcome, recordProviderPayment } from './record.ts'
import { findRequest, requestView } from './request-views.ts'

const EVERY_MS = 2 * 60 * 1000
const GRACE_MS = PAYSTACK_RULES.graceMinutes * 60 * 1000
// Stage 6: a chat's payment link waits 24 hours; after its first half hour it's checked less often
// (Paystack's webhook confirms it first anyway).
const CHAT_FAST_MS = INBOX_RULES.payLinkFastCheckMinutes * 60 * 1000
const CHAT_SLOW_MS = INBOX_RULES.payLinkSlowCheckMinutes * 60 * 1000

export async function checkRequest(deps: PaystackDeps, requestId: string): Promise<RecordOutcome> {
  const outcome = await recordProviderPayment(deps, requestId)
  const now = new Date()
  await deps.db
    .update(paymentRequests)
    .set({
      lastCheckAt: now,
      checks: sql`${paymentRequests.checks} + 1`,
      nextCheckAt:
        outcome === 'recorded' || outcome === 'duplicate'
          ? null
          : sql`case when ${paymentRequests.expiresAt} + interval '10 minutes' > ${now.toISOString()}::timestamptz
              then case when ${paymentRequests.conversationId} is not null
                and ${paymentRequests.createdAt} < ${new Date(now.getTime() - CHAT_FAST_MS).toISOString()}::timestamptz
                then ${new Date(now.getTime() + CHAT_SLOW_MS).toISOString()}::timestamptz
                else ${new Date(now.getTime() + EVERY_MS).toISOString()}::timestamptz end
              else null end`,
    })
    .where(eq(paymentRequests.id, requestId))
  return outcome
}

export async function checkNow(
  deps: PaystackDeps,
  access: Access,
  input: { id: string },
): Promise<PaymentRequestView> {
  requireMoney(access, 'payment.take', TAKE_ONLY)
  const row = await findRequest(deps.db, access, input.id)
  const last = row.lastCheckAt?.getTime() ?? 0
  if (Date.now() - last < PAYSTACK_RULES.checkNowEverySeconds * 1000) throw checkTooSoon()
  if (row.status !== 'paid' && row.status !== 'failed') {
    try {
      await checkRequest(deps, row.id)
    } catch (error) {
      if (error instanceof ProviderError) throw unavailable()
      throw error
    }
  }
  return requestView(deps.db, row.id)
}

export async function expireRequest(deps: PaystackDeps, requestId: string): Promise<boolean> {
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .select({ request: paymentRequests, liveSince: properties.liveSince })
      .from(paymentRequests)
      .innerJoin(properties, eq(properties.id, paymentRequests.propertyId))
      .where(eq(paymentRequests.id, requestId))
      .for('update', { of: paymentRequests })
    if (row?.request.status !== 'waiting') return false
    const { request } = row
    await tx
      .update(paymentRequests)
      .set({ status: 'expired' })
      .where(eq(paymentRequests.id, request.id))
    await recordSystemAudit(
      tx,
      request.organizationId,
      {
        action: 'payment_request.expired',
        entityType: 'payment_request',
        entityId: request.id,
        propertyId: request.propertyId,
        businessDate: request.businessDate,
        after: {
          kind: request.kind,
          gross: request.gross,
          applied: request.applied,
          requestedBy: request.memberName,
          walkIn: request.walkIn,
        },
      },
      'Paystack',
    )
    // Brick 13b: a stay that counted this request at check-in and is still not covered.
    await paystackLapsed(tx, { ...request, status: 'expired' })
    return true
  })
}

// One pass of the job: the checks that are due, then the expiries.
export async function sweepRequests(deps: PaystackDeps, now = new Date()) {
  const due = await deps.db
    .select({ id: paymentRequests.id })
    .from(paymentRequests)
    .where(
      and(
        isNotNull(paymentRequests.nextCheckAt),
        lte(paymentRequests.nextCheckAt, now),
        inArray(paymentRequests.status, ['waiting', 'stopped', 'expired']),
      ),
    )
    .limit(200)
  let recorded = 0
  for (const { id } of due) {
    try {
      if ((await checkRequest(deps, id)) === 'recorded') recorded++
    } catch (error) {
      logger.warn({ err: error, requestId: id }, 'Paystack check failed; tried again later')
    }
  }
  const ended = await deps.db
    .select({ id: paymentRequests.id })
    .from(paymentRequests)
    .where(
      and(
        eq(paymentRequests.status, 'waiting'),
        lte(paymentRequests.expiresAt, new Date(now.getTime() - GRACE_MS)),
      ),
    )
    .limit(200)
  let expired = 0
  for (const { id } of ended) {
    try {
      // One last Verify; a payment found now is recorded instead.
      if ((await checkRequest(deps, id)) === 'recorded') {
        recorded++
        continue
      }
      if (await expireRequest(deps, id)) expired++
    } catch (error) {
      logger.warn({ err: error, requestId: id }, 'Paystack expiry check failed; tried again later')
    }
  }
  return { recorded, expired }
}
