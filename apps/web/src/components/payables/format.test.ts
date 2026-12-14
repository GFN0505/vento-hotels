import { describe, expect, it } from 'vitest'
import { amountOf, billBadge, countLine, overLimitLine, signedNaira, withinLimit } from './format'

describe('payables words', () => {
  it('reads an open bill past its due date as Overdue', () => {
    expect(billBadge({ status: 'approved', overdue: true })).toEqual({
      label: 'Overdue',
      tone: 'rose',
    })
    expect(billBadge({ status: 'pending_approval', overdue: false }).label).toBe(
      'Waiting for approval',
    )
  })

  it('says whose limit a bill is over', () => {
    expect(overLimitLine('500000.00')).toBe(
      'Over your ₦500,000.00 limit. A GM, finance or the owner approves it.',
    )
    expect(overLimitLine('0.00')).toMatch(/^You can't approve bills/)
  })

  it('approves within the limit only, any amount for no limit', () => {
    expect(withinLimit('500000.00', '500000.00')).toBe(true)
    expect(withinLimit('500000.00', '500000.01')).toBe(false)
    expect(withinLimit('0.00', '1.00')).toBe(false)
    expect(withinLimit(null, '99000000.00')).toBe(true)
  })

  it('counts bills and signs petty cash movements', () => {
    expect(countLine({ count: 0, amount: '0.00' })).toBe('No bills')
    expect(countLine({ count: 2, amount: '1250000.00' })).toBe('2 bills · ₦1,250,000.00')
    expect(signedNaira('-12000.00')).toBe('− ₦12,000.00')
    expect(signedNaira('100000.00')).toBe('+ ₦100,000.00')
  })

  it('reads typed amounts with commas and the naira sign', () => {
    expect(amountOf('₦1,250')).toBe('1250.00')
    expect(amountOf('12.345')).toBeUndefined()
    expect(amountOf('abc')).toBeUndefined()
  })
})
