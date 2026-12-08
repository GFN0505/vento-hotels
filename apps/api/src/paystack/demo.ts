// paymentRequests.demo (local and test servers, Demo Paystack connections only): the demo box plays
// Paystack. "Guest pays" stores a charge.success event exactly as Paystack's webhook would and
// works it through the same job (Verify reads it back from the Demo provider); "a different amount"
// pays ₦1,900.00 less (or 10% less on small amounts); "Expire now" ends the wait at once.

import { ORPCError } from '@orpc/server'
import {
  dec,
  feeOn,
  PAYSTACK_DEFAULT_RATE,
  type PaymentRequestKind,
  type PaymentRequestView,
  toAmount,
  toKobo,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { paymentProviderConnections, paymentRequests } from '../db/schema/paystack.ts'
import { requireMoney } from '../folios/context.ts'
import { TAKE_ONLY } from '../folios/errors.ts'
import type { Access } from '../tenancy/access.ts'
import { expireRequest } from './checks.ts'
import type { PaystackDeps } from './context.ts'
import { processEvent, RetryLater, storeEvent } from './events.ts'
import { findRequest, requestView } from './request-views.ts'

const notDemo = () => new ORPCError('NOT_FOUND', { message: 'Demo Paystack is for local servers.' })

export function demoBody(
  request: { reference: string; kind: PaymentRequestKind; organizationId: string; id: string },
  amount: string,
  transactionId: string,
) {
  // The booking site's checkout plays a card payment.
  const card = request.kind !== 'transfer'
  return {
    event: 'charge.success',
    data: {
      id: transactionId,
      status: 'success',
      reference: request.reference,
      amount: toKobo(amount),
      currency: 'NGN',
      fees: toKobo(feeOn(amount, PAYSTACK_DEFAULT_RATE)),
      channel: card ? 'card' : 'bank_transfer',
      paid_at: new Date().toISOString(),
      metadata: { organizationId: request.organizationId, requestId: request.id },
      authorization: card
        ? { brand: 'visa', last4: '4081', card_type: 'visa' }
        : { sender_bank: 'Guaranty Trust Bank' },
    },
  }
}

export async function demoOutcome(
  deps: PaystackDeps,
  access: Access,
  input: { id: string; outcome: 'pay' | 'pay_different' | 'expire' },
): Promise<PaymentRequestView> {
  requireMoney(access, 'payment.take', TAKE_ONLY)
  if (!deps.payments.demoAllowed) throw notDemo()
  const row = await findRequest(deps.db, access, input.id)
  const [connection] = await deps.db
    .select()
    .from(paymentProviderConnections)
    .where(eq(paymentProviderConnections.id, row.connectionId))
  if (connection?.provider !== 'demo') throw notDemo()
  if (input.outcome === 'expire') {
    await deps.db
      .update(paymentRequests)
      .set({ expiresAt: new Date() })
      .where(eq(paymentRequests.id, row.id))
    await expireRequest(deps, row.id)
    return requestView(deps.db, row.id)
  }
  const gross = dec(row.gross)
  const less = dec('1900.00').lessThan(gross.times('0.1')) ? dec('1900.00') : gross.times('0.1')
  const amount = toAmount(input.outcome === 'pay' ? gross : gross.minus(less).floor())
  const body = demoBody(row, amount, `demo-${row.id}`)
  const stored = await storeEvent(deps, connection, JSON.stringify(body))
  if (!stored.processed) {
    try {
      await processEvent(deps, stored.id)
    } catch (error) {
      if (!(error instanceof RetryLater)) throw error
    }
  }
  return requestView(deps.db, row.id)
}
