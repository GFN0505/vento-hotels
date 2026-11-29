import { describe, expect, it } from 'vitest'
import {
  feeOn,
  feeRateWords,
  fromKobo,
  grossUp,
  modeOfKey,
  PAYSTACK_DEFAULT_RATE,
  paystackPaymentWords,
  secretKeySchema,
  toKobo,
} from './paystack.ts'

const rate = PAYSTACK_DEFAULT_RATE
const up = (applied: string, feePayer: 'guest' | 'hotel' = 'guest') =>
  grossUp({ applied, rate, feePayer })

describe('grossUp', () => {
  it("matches the spec's three examples", () => {
    expect(up('299900.00')).toMatchObject({ gross: '301900.00', guestFee: '2000.00' })
    expect(up('14500.00')).toMatchObject({ gross: '14822.34', guestFee: '322.34' })
    expect(up('2000.00')).toMatchObject({ gross: '2030.46', guestFee: '30.46' })
  })

  it('caps the fee at ₦2,000.00, exactly at the edge too', () => {
    // 1.5% of G + 100 = 2000 at G = 126,666.67: the cap takes over just above.
    const below = up('124666.67')
    expect(Number(below.guestFee)).toBeLessThanOrEqual(2000)
    expect(up('200000.00')).toMatchObject({ gross: '202000.00', guestFee: '2000.00' })
    const edge = up('124700.00')
    expect(edge.guestFee).toBe('2000.00')
  })

  it('waives the flat fee when the gross is under ₦2,500.00, either side of the edge', () => {
    // (A + 100) / 0.985 = 2,500 at A = 2,362.50: just above keeps the flat fee.
    expect(up('2362.50')).toMatchObject({ gross: '2500.00', guestFee: '137.50' })
    expect(up('2362.49').gross).toBe('2398.47')
    expect(up('100.00')).toMatchObject({ gross: '101.53', guestFee: '1.53' })
  })

  it('asks for the amount itself when the hotel pays the fee', () => {
    expect(up('299900.00', 'hotel')).toEqual({
      gross: '299900.00',
      guestFee: '0.00',
      estimatedFee: '2000.00',
    })
  })

  it('works on a negotiated rate', () => {
    const custom = { percent: '1.25', flat: '0.00', flatWaivedBelow: '0.00', cap: '1500.00' }
    expect(grossUp({ applied: '10000.00', rate: custom, feePayer: 'guest' }).gross).toBe('10126.59')
  })
})

describe('feeOn', () => {
  it("is Paystack's fee on what the guest paid, so the gross-up nets the amount", () => {
    expect(feeOn('301900.00', rate)).toBe('2000.00')
    expect(feeOn('14822.34', rate)).toBe('322.34')
    expect(feeOn('2030.46', rate)).toBe('30.46')
  })
})

describe('kobo', () => {
  it('converts whole kobo only, both ways', () => {
    expect(toKobo('301900.00')).toBe(30190000)
    expect(toKobo('14822.34')).toBe(1482234)
    expect(toKobo('0.01')).toBe(1)
    expect(() => toKobo('1.005')).toThrow()
    expect(fromKobo(1482234)).toBe('14822.34')
    expect(fromKobo('30190000')).toBe('301900.00')
    expect(() => fromKobo('1.5')).toThrow()
  })
})

describe('keys and words', () => {
  it('reads the mode from the key and refuses anything else', () => {
    expect(secretKeySchema.safeParse('sk_live_4f2aabcdef12').success).toBe(true)
    expect(secretKeySchema.safeParse('pk_live_4f2aabcdef12').success).toBe(false)
    expect(secretKeySchema.safeParse('sk_live_').success).toBe(false)
    expect(modeOfKey('sk_test_abcdefgh12')).toBe('test')
    expect(modeOfKey('sk_live_abcdefgh12')).toBe('live')
  })

  it('says the rate and the payment the way the desk reads them', () => {
    expect(feeRateWords(rate)).toBe('1.5% + ₦100, ₦100 waived under ₦2,500, capped at ₦2,000')
    expect(
      paystackPaymentWords({ providerChannel: 'card', cardBrand: 'visa', cardLast4: '4081' }),
    ).toBe('Paystack card · Visa ••••4081')
    expect(
      paystackPaymentWords({ providerChannel: 'bank_transfer', cardBrand: null, cardLast4: null }),
    ).toBe('Paystack transfer')
  })
})
