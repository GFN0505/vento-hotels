import { describe, expect, it } from 'vitest'
import { lateCheckOutHint } from './late-check-out'

const base = {
  price: '70000.00',
  percent: '50',
  after: false,
  halfUntil: '18:00',
  nightRate: '140000.00',
}

describe('late check-out hint', () => {
  it('says which share of the night and why', () => {
    expect(lateCheckOutHint(base)).toBe(
      "Half a night at ₦140,000.00, leaving by 18:00: the hotel's late check-out rule. Change the price if you agreed another.",
    )
    expect(lateCheckOutHint({ ...base, percent: '100', after: true, price: '140000.00' })).toMatch(
      /^A full night at ₦140,000\.00, leaving after 18:00/,
    )
    expect(lateCheckOutHint({ ...base, percent: '25' })).toMatch(/^25% of a night/)
  })

  it('says nothing when there is no price to start from', () => {
    expect(
      lateCheckOutHint({ ...base, price: null, nightRate: null, halfUntil: null }),
    ).toBeUndefined()
  })
})
