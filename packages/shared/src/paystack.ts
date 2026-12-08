// Paystack at the desk (spec: docs/specs/stage-1-paystack-desk-payments.md, decision 0034): the
// vocabulary, the fee rates Vento seeds a connection with (configuration, versioned per connection,
// never edited in place), the gross-up the server and the web app share, and integer kobo for
// Paystack. All on the decimal helpers, never floats.
import { z } from 'zod'
import { type Decimal, dec, formatMoney, toAmount } from './money.ts'

export const PROVIDER_KINDS = ['paystack', 'demo'] as const
export type ProviderKind = (typeof PROVIDER_KINDS)[number]
export const PROVIDER_MODES = ['live', 'test'] as const
export type ProviderMode = (typeof PROVIDER_MODES)[number]
export const FEE_PAYERS = ['guest', 'hotel'] as const
export type FeePayer = (typeof FEE_PAYERS)[number]
export const feePayerSchema = z.enum(FEE_PAYERS)

// `checkout` is the booking site's (Stage 4 brick 2): the desk asks for a transfer or a card only.
export const PAYMENT_REQUEST_KINDS = ['transfer', 'card', 'checkout'] as const
export type PaymentRequestKind = (typeof PAYMENT_REQUEST_KINDS)[number]
export const paymentRequestKindSchema = z.enum(PAYMENT_REQUEST_KINDS)
export const DESK_REQUEST_KINDS = ['transfer', 'card'] as const
export type DeskRequestKind = (typeof DESK_REQUEST_KINDS)[number]
export const deskRequestKindSchema = z.enum(DESK_REQUEST_KINDS)
export const PAYMENT_REQUEST_STATUSES = ['waiting', 'paid', 'expired', 'stopped', 'failed'] as const
export type PaymentRequestStatus = (typeof PAYMENT_REQUEST_STATUSES)[number]

// Configuration (spec, "Payment request"): Paystack's minimum, how long a one-time account or card
// link is shown, and how long after expiry the server keeps checking for a late payment.
export const PAYSTACK_RULES = {
  minimum: '100.00',
  expiresMinutes: 30,
  graceMinutes: 10,
  // The desk's patience before falling back to the reference form.
  answerSeconds: 8,
  pollSeconds: 3,
  checkNowAfterSeconds: 120,
  checkNowEverySeconds: 15,
} as const

// One version of a connection's fee rates. `percent` is a percentage ("1.5" = 1.5%).
export type FeeRate = {
  percent: string
  flat: string
  flatWaivedBelow: string
  cap: string
}

// Vento's default for Paystack Nigeria local payments (paystack.com/pricing, checked 29 Nov 2026).
export const PAYSTACK_DEFAULT_RATE = {
  percent: '1.5',
  flat: '100.00',
  flatWaivedBelow: '2500.00',
  cap: '2000.00',
  source: 'paystack.com/pricing',
  checkedOn: '2026-11-29',
} as const satisfies FeeRate & { source: string; checkedOn: string }

const ceilKobo = (value: Decimal) => value.toDecimalPlaces(2, 2) // ROUND_CEIL

// What the guest is asked to pay so the hotel receives `applied` after Paystack's fee (spec, "Fee"):
// G = ceil((A + F) / (1 − p)); capped at A + C; under the waiver threshold G = ceil(A / (1 − p)).
// When the hotel pays the fee, G = A and `estimatedFee` is what Paystack will likely keep.
export function grossUp(input: { applied: string; rate: FeeRate; feePayer: FeePayer }): {
  gross: string
  guestFee: string
  estimatedFee: string
} {
  const applied = dec(input.applied)
  const p = dec(input.rate.percent).dividedBy(100)
  const flat = dec(input.rate.flat)
  const cap = dec(input.rate.cap)
  const keep = dec('1').minus(p)
  let gross = ceilKobo(applied.plus(flat).dividedBy(keep))
  if (p.times(gross).plus(flat).greaterThan(cap)) gross = applied.plus(cap)
  if (gross.lessThan(input.rate.flatWaivedBelow)) gross = ceilKobo(applied.dividedBy(keep))
  const fee = gross.minus(applied)
  if (input.feePayer === 'hotel') {
    return { gross: toAmount(applied), guestFee: '0.00', estimatedFee: toAmount(fee) }
  }
  return { gross: toAmount(gross), guestFee: toAmount(fee), estimatedFee: toAmount(fee) }
}

// Paystack's fee on what the guest paid, as its pricing reads (the demo provider's settlement and a
// hotel-pays estimate): p × G, plus F from the waiver threshold up, capped, half-up to the kobo.
export function feeOn(gross: string, rate: FeeRate): string {
  const g = dec(gross)
  let fee = g.times(rate.percent).dividedBy(100)
  if (!g.lessThan(rate.flatWaivedBelow)) fee = fee.plus(rate.flat)
  if (fee.greaterThan(rate.cap)) fee = dec(rate.cap)
  return toAmount(fee)
}

// Integer kobo for Paystack: ₦125,000.00 → 12500000. Throws on anything but whole kobo.
export function toKobo(amount: string): number {
  const kobo = dec(amount).times(100)
  if (!kobo.isInteger()) throw new Error('Paystack amounts are whole kobo')
  const value = kobo.toNumber()
  if (!Number.isSafeInteger(value)) throw new Error('Amount too large for Paystack')
  return value
}

export function fromKobo(kobo: number | string): string {
  const value = dec(String(kobo))
  if (!value.isInteger()) throw new Error('Paystack amounts are whole kobo')
  return toAmount(value.dividedBy(100))
}

// "sk_live_…" or "sk_test_…", letters and digits after the prefix.
export const secretKeySchema = z
  .string()
  .trim()
  .regex(
    /^sk_(live|test)_[A-Za-z0-9]{8,200}$/,
    'Paste the secret key from Paystack › Settings › API keys & webhooks.',
  )
export const modeOfKey = (key: string): ProviderMode =>
  key.startsWith('sk_live_') ? 'live' : 'test'

// "1.5% + ₦100, ₦100 waived under ₦2,500, capped at ₦2,000"
export function feeRateWords(rate: FeeRate): string {
  const short = (amount: string) => formatMoney({ amount, currency: 'NGN' }).replace(/\.00$/, '')
  return `${dec(rate.percent).toString()}% + ${short(rate.flat)}, ${short(rate.flat)} waived under ${short(rate.flatWaivedBelow)}, capped at ${short(rate.cap)}`
}

// Our reference for a request: what Paystack echoes back and what Verify is called with.
export const requestReference = (requestId: string) => `vh_${requestId}`
export const REQUEST_REFERENCE = /^vh_[0-9a-f-]{36}$/

// "Paystack transfer", "Paystack card · Visa ••••4081"
export function paystackPaymentWords(payment: {
  providerChannel: string | null
  cardBrand: string | null
  cardLast4: string | null
}): string {
  if (payment.providerChannel === 'card') {
    const brand = payment.cardBrand
      ? payment.cardBrand.charAt(0).toUpperCase() + payment.cardBrand.slice(1).toLowerCase()
      : null
    const card = [brand, payment.cardLast4 ? `••••${payment.cardLast4}` : null]
      .filter(Boolean)
      .join(' ')
    return card ? `Paystack card · ${card}` : 'Paystack card'
  }
  return 'Paystack transfer'
}
