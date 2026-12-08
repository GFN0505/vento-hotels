// What the booking site asks a guest to pay now (Stage 4 brick 2): exact strings, rounded once.
import { describe, expect, it } from 'vitest'
import { sitePayNow, sitePayView } from './booking-site.ts'
import { PAYSTACK_DEFAULT_RATE } from './paystack.ts'

const stay = { total: '271000.00', firstNight: '135500.00', nonRefundable: false }

describe('sitePayNow', () => {
  it('asks nothing when the guest pays at the hotel', () => {
    expect(sitePayNow({ payment: 'hotel' }, stay)).toBeNull()
  })

  it('asks the first night all-in', () => {
    expect(sitePayNow({ payment: 'deposit', depositRule: 'first_night' }, stay)).toEqual({
      kind: 'deposit',
      amount: '135500.00',
    })
  })

  it('rounds a percentage of the stay once, half-up, to the kobo', () => {
    const odd = { ...stay, total: '100000.05' }
    expect(
      sitePayNow({ payment: 'deposit', depositRule: 'percent', depositPercent: '30' }, odd),
    ).toEqual({ kind: 'deposit', amount: '30000.02' })
    expect(
      sitePayNow(
        { payment: 'deposit', depositRule: 'percent', depositPercent: '15' },
        {
          ...stay,
          total: '100000.10',
        },
      ),
    ).toEqual({ kind: 'deposit', amount: '15000.02' })
  })

  it('asks the whole stay for full payment, and 100% reads as full', () => {
    expect(sitePayNow({ payment: 'full' }, stay)).toEqual({ kind: 'full', amount: '271000.00' })
    expect(
      sitePayNow({ payment: 'deposit', depositRule: 'percent', depositPercent: '100' }, stay),
    ).toEqual({ kind: 'full', amount: '271000.00' })
  })

  it('asks the whole stay on a non-refundable plan whatever the setting', () => {
    expect(sitePayNow({ payment: 'hotel' }, { ...stay, nonRefundable: true })).toEqual({
      kind: 'full',
      amount: '271000.00',
    })
  })

  it("never asks below Paystack's minimum or above the stay", () => {
    expect(
      sitePayNow(
        { payment: 'deposit', depositRule: 'percent', depositPercent: '10' },
        {
          total: '500.00',
          firstNight: '500.00',
          nonRefundable: false,
        },
      ),
    ).toEqual({ kind: 'deposit', amount: '100.00' })
    expect(
      sitePayNow(
        { payment: 'deposit', depositRule: 'first_night' },
        {
          total: '80.00',
          firstNight: '80.00',
          nonRefundable: false,
        },
      ),
    ).toEqual({ kind: 'full', amount: '80.00' })
  })
})

describe('sitePayView', () => {
  it('adds the fee for the guest and leaves the rest for the hotel', () => {
    const view = sitePayView(
      '271000.00',
      { kind: 'deposit', amount: '81300.00' },
      { rate: PAYSTACK_DEFAULT_RATE, feePayer: 'guest' },
    )
    expect(view).toMatchObject({
      now: '81300.00',
      fee: '1339.60',
      charge: '82639.60',
      later: '189700.00',
      nowText: '₦81,300',
      laterText: '₦189,700',
    })
  })

  it('adds nothing when the hotel pays the fee', () => {
    const view = sitePayView(
      '271000.00',
      { kind: 'full', amount: '271000.00' },
      { rate: PAYSTACK_DEFAULT_RATE, feePayer: 'hotel' },
    )
    expect(view).toMatchObject({ fee: '0.00', charge: '271000.00', later: '0.00' })
  })
})
