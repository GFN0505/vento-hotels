import { describe, expect, it } from 'vitest'
import { coverOf, payLaterInputSchema } from './cover.ts'

const none = { received: '0.00', paystackWaiting: '0.00', company: null }

describe('coverOf (spec: "The rule")', () => {
  it('is covered when nothing is owed, and a ₦0.00 stay is covered', () => {
    expect(coverOf({ ...none, total: '0.00' })).toMatchObject({ notCovered: '0.00', covered: true })
  })

  it('leaves the whole stay not covered when nothing came in', () => {
    expect(coverOf({ ...none, total: '300000.00' })).toMatchObject({
      notCovered: '300000.00',
      covered: false,
    })
  })

  it('takes received money first: a part-paid stay (Mrs Okafor)', () => {
    const cover = coverOf({ ...none, total: '336000.00', received: '150000.00' })
    expect(cover).toMatchObject({ notCovered: '186000.00', covered: false })
  })

  it('never goes below ₦0.00: a deposit larger than the stay is credit', () => {
    const cover = coverOf({ ...none, total: '216000.00', received: '250000.00' })
    expect(cover).toMatchObject({ notCovered: '0.00', covered: true, paystackWaiting: '0.00' })
  })

  it('counts a Paystack request waiting, only up to what is left', () => {
    const cover = coverOf({
      ...none,
      total: '336000.00',
      received: '150000.00',
      paystackWaiting: '200000.00',
    })
    expect(cover).toMatchObject({ paystackWaiting: '186000.00', notCovered: '0.00' })
  })

  it('applies the company last, up to its routed part and its credit left', () => {
    const company = { routed: '360000.00', creditLeft: '5000000.00' }
    expect(coverOf({ ...none, total: '360000.00', company })).toMatchObject({
      company: '360000.00',
      covered: true,
    })
    // Short of credit: the rest is not covered.
    const short = coverOf({
      ...none,
      total: '360000.00',
      company: { routed: '360000.00', creditLeft: '120000.00' },
    })
    expect(short).toMatchObject({ company: '120000.00', notCovered: '240000.00' })
    // Over its limit already: covers nothing.
    const over = coverOf({
      ...none,
      total: '360000.00',
      company: { routed: '360000.00', creditLeft: '-5000.00' },
    })
    expect(over).toMatchObject({ company: '0.00', notCovered: '360000.00' })
    // Room nights only: the guest's extras stay with the guest.
    const nights = coverOf({
      ...none,
      total: '380000.00',
      company: { routed: '360000.00', creditLeft: '5000000.00' },
    })
    expect(nights).toMatchObject({ company: '360000.00', notCovered: '20000.00' })
  })

  it('applies received, Paystack and company in that order', () => {
    const cover = coverOf({
      total: '500000.00',
      received: '100000.00',
      paystackWaiting: '150000.00',
      company: { routed: '500000.00', creditLeft: '200000.00' },
    })
    expect(cover).toMatchObject({
      received: '100000.00',
      paystackWaiting: '150000.00',
      company: '200000.00',
      notCovered: '50000.00',
    })
  })

  it('keeps kobo exact (no floats)', () => {
    const cover = coverOf({ ...none, total: '0.30', received: '0.10', paystackWaiting: '0.10' })
    expect(cover.notCovered).toBe('0.10')
  })
})

describe('payLaterInputSchema', () => {
  it('needs a reason of 3 to 200 characters', () => {
    expect(payLaterInputSchema.safeParse({ reason: 'ok' }).success).toBe(false)
    expect(payLaterInputSchema.safeParse({ reason: 'Pays at check-out' }).success).toBe(true)
    expect(payLaterInputSchema.safeParse({ reason: 'x'.repeat(201) }).success).toBe(false)
  })
})
