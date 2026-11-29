// Paystack's payloads to our types (the `paystack` skill): kobo to naira on the decimal helpers,
// Paystack's statuses and channels to ours, and the webhook signature (HMAC-SHA512 of the raw body
// with the secret key, compared in constant time). Fields not listed are never read.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { calendarDateIn, fromKobo } from '@vento/shared'
import { z } from 'zod'
import type { Settlement, Verified } from '../../providers/payments.ts'

export function signatureOf(rawBody: string, secretKey: string): string {
  return createHmac('sha512', secretKey).update(rawBody, 'utf8').digest('hex')
}

export function signatureMatches(rawBody: string, signature: string, secretKey: string): boolean {
  const expected = Buffer.from(signatureOf(rawBody, secretKey), 'hex')
  const given = Buffer.from(signature.trim(), 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

const kobo = z.union([z.number().int(), z.string().regex(/^\d+$/)])

export const transactionSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  status: z.string(),
  reference: z.string(),
  amount: kobo,
  currency: z.string(),
  fees: kobo.nullish(),
  channel: z.string().nullish(),
  paid_at: z.string().nullish(),
  metadata: z.unknown().nullish(),
  authorization: z
    .object({
      brand: z.string().nullish(),
      card_type: z.string().nullish(),
      last4: z.string().nullish(),
      bank: z.string().nullish(),
      sender_bank: z.string().nullish(),
    })
    .nullish(),
})

const STATUSES = new Set(['success', 'pending', 'failed', 'abandoned', 'reversed'])

function metadataOf(raw: unknown): Verified['metadata'] {
  const parsed = z
    .object({
      organizationId: z.string().optional(),
      propertyId: z.string().optional(),
      entityId: z.string().optional(),
      requestId: z.string().optional(),
    })
    .safeParse(typeof raw === 'string' ? safeJson(raw) : raw)
  return parsed.success ? parsed.data : {}
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function toVerified(raw: z.infer<typeof transactionSchema>): Verified {
  const channel =
    raw.channel === 'card' ? 'card' : raw.channel === 'bank_transfer' ? 'bank_transfer' : 'other'
  const auth = raw.authorization
  const last4 = auth?.last4 && /^\d{4}$/.test(auth.last4) ? auth.last4 : null
  return {
    status: STATUSES.has(raw.status) ? (raw.status as Verified['status']) : 'unknown',
    reference: raw.reference,
    transactionId: raw.id,
    currency: raw.currency,
    amount: fromKobo(raw.amount),
    fee: raw.fees === null || raw.fees === undefined ? null : fromKobo(raw.fees),
    channel,
    cardBrand: channel === 'card' ? (auth?.brand ?? auth?.card_type ?? null) : null,
    cardLast4: channel === 'card' ? last4 : null,
    senderBank: channel === 'bank_transfer' ? (auth?.sender_bank ?? auth?.bank ?? null) : null,
    metadata: metadataOf(raw.metadata),
    paidAt: raw.paid_at ? new Date(raw.paid_at) : null,
  }
}

export const settlementSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  status: z.string(),
  settlement_date: z.string(),
  // Net of fees, in kobo; older payloads name it total_amount.
  effective_amount: kobo.nullish(),
  total_amount: kobo.nullish(),
})

export function toSettlement(raw: z.infer<typeof settlementSchema>): Settlement {
  const net = raw.effective_amount ?? raw.total_amount ?? 0
  return {
    id: raw.id,
    settledOn: calendarDateIn('Africa/Lagos', new Date(raw.settlement_date)),
    netTotal: fromKobo(net),
    status: raw.status,
  }
}
