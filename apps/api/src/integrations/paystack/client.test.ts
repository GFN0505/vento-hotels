// PaystackProvider against a stand-in fetch: what it sends (integer kobo, our reference, ids-only
// metadata, the card channel), how Paystack's answers map, and its errors in our codes. The opt-in
// block at the end runs against Paystack test mode with PAYSTACK_TEST_SECRET_KEY.
import { describe, expect, it } from 'vitest'
import { ProviderError } from '../../providers/payments.ts'
import { PaystackProvider } from './client.ts'
import { signatureMatches, signatureOf } from './mapping.ts'

type Call = { url: string; init: RequestInit | undefined }

function fakeFetch(answers: { status: number; body: unknown }[]) {
  const calls: Call[] = []
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const next = answers.shift() ?? { status: 500, body: {} }
    return new Response(JSON.stringify(next.body), { status: next.status })
  }) as unknown as typeof fetch
  return { fn, calls }
}

const request = {
  reference: 'vh_01a22897-0000-7000-8000-000000000001',
  gross: '301900.00',
  email: 'vh_01a22897-0000-7000-8000-000000000001@guests.vento.invalid',
  expiresAt: new Date('2026-11-25T13:32:00Z'),
  metadata: { organizationId: 'o', propertyId: 'p', entityId: 'e', requestId: 'r' },
}

describe('PaystackProvider', () => {
  it('asks for a one-time account in kobo with our reference and returns it', async () => {
    const { fn, calls } = fakeFetch([
      {
        status: 200,
        body: {
          status: true,
          data: {
            account_number: '9912345678',
            account_name: 'Kora Hospitality Ltd',
            bank: { name: 'Paystack-Titan' },
            account_expires_at: '2026-11-25T13:32:00Z',
          },
        },
      },
    ])
    const provider = new PaystackProvider('sk_test_x', { apiBase: 'https://api.test', fetch: fn })
    const account = await provider.createTransferRequest(request)
    expect(account).toMatchObject({ accountNumber: '9912345678', bankName: 'Paystack-Titan' })
    const sent = JSON.parse(String(calls[0]?.init?.body))
    expect(calls[0]?.url).toBe('https://api.test/charge')
    expect(sent).toMatchObject({
      amount: '30190000',
      reference: request.reference,
      bank_transfer: { account_expires_at: '2026-11-25T13:32:00.000Z' },
    })
    expect(Object.keys(sent.metadata).sort()).toEqual([
      'entityId',
      'organizationId',
      'propertyId',
      'requestId',
    ])
  })

  it('initializes a card-only link', async () => {
    const { fn, calls } = fakeFetch([
      {
        status: 200,
        body: { status: true, data: { authorization_url: 'https://checkout.paystack.com/x' } },
      },
    ])
    const provider = new PaystackProvider('sk_test_x', { apiBase: 'https://api.test', fetch: fn })
    expect((await provider.createCardRequest(request)).checkoutUrl).toBe(
      'https://checkout.paystack.com/x',
    )
    expect(JSON.parse(String(calls[0]?.init?.body)).channels).toEqual(['card'])
  })

  it('maps Verify: naira from kobo, the card, and nothing for an unknown reference', async () => {
    const { fn } = fakeFetch([
      {
        status: 200,
        body: {
          status: true,
          data: {
            id: 4099,
            status: 'success',
            reference: request.reference,
            amount: 1482234,
            currency: 'NGN',
            fees: 32234,
            channel: 'card',
            paid_at: '2026-11-25T13:10:00Z',
            metadata: { organizationId: 'o' },
            authorization: { brand: 'visa', last4: '4081' },
          },
        },
      },
      { status: 400, body: { status: false, message: 'Transaction reference not found' } },
    ])
    const provider = new PaystackProvider('sk_test_x', { apiBase: 'https://api.test', fetch: fn })
    expect(await provider.verify(request.reference)).toMatchObject({
      status: 'success',
      amount: '14822.34',
      fee: '322.34',
      channel: 'card',
      cardBrand: 'visa',
      cardLast4: '4081',
      transactionId: '4099',
    })
    expect(await provider.verify('vh_unknown')).toBeNull()
  })

  it('treats only a missing transaction as not paid yet; 403 and 429 are Paystack not answering', async () => {
    const missing = fakeFetch([{ status: 404, body: { status: false, message: 'Not found' } }])
    expect(
      await new PaystackProvider('k', { apiBase: 'https://a', fetch: missing.fn }).verify('vh_x'),
    ).toBeNull()
    for (const status of [403, 429]) {
      const refused = fakeFetch([{ status, body: { status: false, message: 'Slow down' } }])
      await expect(
        new PaystackProvider('k', { apiBase: 'https://a', fetch: refused.fn }).verify('vh_x'),
      ).rejects.toMatchObject({ code: 'unavailable' })
    }
    const other = fakeFetch([
      { status: 400, body: { status: false, message: 'Invalid reference' } },
    ])
    await expect(
      new PaystackProvider('k', { apiBase: 'https://a', fetch: other.fn }).verify('vh_x'),
    ).rejects.toMatchObject({ code: 'rejected' })
  })

  it('reads errors in our codes and retries a 5xx once', async () => {
    const rejected = fakeFetch([{ status: 401, body: { status: false, message: 'Invalid key' } }])
    await expect(
      new PaystackProvider('sk_live_bad', { apiBase: 'https://a', fetch: rejected.fn }).verifyKey(),
    ).rejects.toMatchObject({ code: 'key_rejected' })
    const down = fakeFetch([
      { status: 502, body: {} },
      { status: 503, body: {} },
    ])
    const error = await new PaystackProvider('k', { apiBase: 'https://a', fetch: down.fn })
      .createTransferRequest(request)
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderError)
    expect((error as ProviderError).code).toBe('unavailable')
    expect(down.calls).toHaveLength(2)
    const big = fakeFetch([
      { status: 400, body: { status: false, message: 'Amount exceeds the maximum allowed' } },
    ])
    await expect(
      new PaystackProvider('k', { apiBase: 'https://a', fetch: big.fn }).createCardRequest(request),
    ).rejects.toMatchObject({ code: 'amount_too_large' })
  })

  it('checks webhook signatures over the raw body, timing-safe', () => {
    const body = '{"event":"charge.success","data":{"reference":"vh_x"}}'
    const signature = signatureOf(body, 'sk_live_a')
    expect(signatureMatches(body, signature, 'sk_live_a')).toBe(true)
    expect(signatureMatches(`${body} `, signature, 'sk_live_a')).toBe(false)
    expect(signatureMatches(body, signature, 'sk_live_b')).toBe(false)
    expect(signatureMatches(body, 'not-hex', 'sk_live_a')).toBe(false)
  })
})

// Opt-in: Paystack's own test mode (never a live key). Skipped unless the key is set.
const testKey = process.env.PAYSTACK_TEST_SECRET_KEY
describe.skipIf(!testKey?.startsWith('sk_test_'))('Paystack test mode (opt-in)', () => {
  const provider = new PaystackProvider(testKey ?? '', { apiBase: 'https://api.paystack.co' })
  const reference = `vh_${crypto.randomUUID()}`
  const ask = {
    ...request,
    reference,
    email: `${reference}@guests.vento.invalid`,
    gross: '1000.00',
  }

  it('accepts the key, makes an account and a card link, verifies and lists settlements', async () => {
    await provider.verifyKey()
    const card = await provider.createCardRequest(ask)
    expect(card.checkoutUrl).toMatch(/^https:\/\//)
    const verified = await provider.verify(reference)
    expect(verified?.status).not.toBe('success')
    expect(Array.isArray(await provider.listSettlements('2026-11-01'))).toBe(true)
  })
})
