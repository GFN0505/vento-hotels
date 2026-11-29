// Test helpers for Paystack at the desk: Kora's Paystack connected with an in-memory Paystack (the
// harness's MemoryPaystack accepts the keys tests add), requests through the HTTP flow, webhooks
// signed with the real HMAC, and Paystack's transactions as Verify returns them.
import { fromKobo, newId, type PaymentRequestView, type PaystackCard } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { paymentProviderConnections } from '../db/schema/paystack.ts'
import type { KoraFolios } from '../folios/testing.ts'
import { signatureOf } from '../integrations/paystack/mapping.ts'
import type { Verified } from '../providers/payments.ts'
import { rpc } from '../reservations/change/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import type { createTestApp } from '../test/harness.ts'
import type { PaystackDeps } from './context.ts'
import { openSecret } from './secrets.ts'

type TestApp = ReturnType<typeof createTestApp>

export const LIVE_KEY = 'sk_live_koraHospitality4f2a'
export const TEST_KEY = 'sk_test_koraHospitality9b1c'

export const depsOf = (t: TestApp): PaystackDeps => ({
  db: t.db,
  email: t.email,
  webOrigin: 'http://localhost:5180',
  payments: t.payments,
})

export async function connect(
  t: TestApp,
  k: KoraFolios,
  extra: Record<string, unknown> = { secretKey: LIVE_KEY },
) {
  t.paystack.keys.add(LIVE_KEY)
  t.paystack.keys.add(TEST_KEY)
  return rpc<PaystackCard>(t, k.finance.cookie, 'paystack/connection/connect', {
    propertyId: k.vi.id,
    paysIntoBankAccountId: k.zenith.id,
    ...extra,
  })
}

export const ask = (
  t: TestApp,
  who: Person,
  stayId: string,
  kind: 'transfer' | 'card',
  applied: string,
  extra: Record<string, unknown> = {},
) =>
  rpc<PaymentRequestView>(t, who.cookie, 'paymentRequests/create', {
    idempotencyKey: newId(),
    id: newId(),
    stayId,
    kind,
    applied,
    ...extra,
  })

// What Verify would return for a request once the guest paid `amount` (naira).
export function paid(
  request: Pick<PaymentRequestView, 'id' | 'kind'>,
  organizationId: string,
  amount: string,
  overrides: Partial<Verified> = {},
): Verified {
  return {
    status: 'success',
    reference: `vh_${request.id}`,
    transactionId: `tx-${request.id}`,
    currency: 'NGN',
    amount,
    fee: null,
    channel: request.kind === 'card' ? 'card' : 'bank_transfer',
    cardBrand: request.kind === 'card' ? 'visa' : null,
    cardLast4: request.kind === 'card' ? '4081' : null,
    senderBank: request.kind === 'card' ? null : 'Guaranty Trust Bank',
    metadata: { organizationId, requestId: request.id },
    paidAt: new Date(),
    ...overrides,
  }
}

// A charge.success body as Paystack sends it (amount in kobo).
export function chargeBody(
  request: Pick<PaymentRequestView, 'id' | 'kind'>,
  organizationId: string,
  kobo: number,
) {
  return JSON.stringify({
    event: 'charge.success',
    data: {
      id: `tx-${request.id}`,
      status: 'success',
      reference: `vh_${request.id}`,
      amount: kobo,
      currency: 'NGN',
      channel: request.kind === 'card' ? 'card' : 'bank_transfer',
      metadata: { organizationId, requestId: request.id },
    },
  })
}

// The connection's webhook token, as its card shows it to editors.
export async function tokenOf(t: TestApp, entityId: string) {
  const [row] = await t.db
    .select({ sealed: paymentProviderConnections.webhookTokenSealed })
    .from(paymentProviderConnections)
    .where(eq(paymentProviderConnections.entityId, entityId))
  return row ? openSecret(row.sealed) : ''
}

export async function postWebhook(t: TestApp, token: string, body: string, key: string | null) {
  return t.app.request(`/webhooks/paystack/${token}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(key ? { 'x-paystack-signature': signatureOf(body, key) } : {}),
    },
    body,
  })
}

export const naira = (kobo: number) => fromKobo(kobo)
