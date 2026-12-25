import { describe, expect, it } from 'vitest'
import { limitsOf, limitWords } from './discount-limits'
import { overLimitNotice } from './new/booking-model'

const quote = { discount: { percent: '10', amountOff: null, limit: null, within: true } }
const discount = {
  kind: 'percent' as const,
  value: '10',
  reason: 'repeat_guest' as const,
  reasonText: '',
  note: '',
}

describe('the discount limit (P2-5)', () => {
  it("reads the owner's no limit as no limit, never 0%", () => {
    const owner = limitsOf({ canDiscount: true, discountLimit: null })
    expect(owner.discountLimit).toBeNull()
    expect(limitWords(owner)).toBe('No limit on your discounts.')
    expect(overLimitNotice(discount, quote, owner)).toBeUndefined()
  })

  it("shows a capped member's real limit and warns over it", () => {
    const desk = limitsOf({ canDiscount: true, discountLimit: '12.00' })
    expect(limitWords(desk)).toBe('Your limit: 12%')
    expect(
      overLimitNotice(
        { ...discount, value: '15' },
        { discount: { ...quote.discount, percent: '15' } },
        desk,
      ),
    ).toBe(
      '15% is over your 12% discount limit. A manager with a higher limit can approve it when you book.',
    )
  })

  it('gives nothing until the answer is in', () => {
    expect(limitsOf(undefined)).toEqual({ canDiscount: false, discountLimit: '0' })
  })
})
