import { describe, expect, it } from 'vitest'
import {
  amountOf,
  approvalLine,
  billBadge,
  countLine,
  overLimitLine,
  signedNaira,
  withinLimit,
} from './format'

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

// D42 (stage-6 test fixes): nobody approves their own bill; the owner self-approves.
describe('approvalLine', () => {
  it('tells the enterer someone else approves, and the owner it is self-approved', () => {
    expect(approvalLine({ limit: '500000.00', total: '1000.00', owner: false, own: true })).toBe(
      'You raised this bill, so someone else approves it.',
    )
    expect(approvalLine({ limit: null, total: '1000.00', owner: true, own: true })).toMatch(
      /^As the owner, you approve it yourself/,
    )
    expect(approvalLine({ limit: '0.00', total: '1000.00', owner: false, own: false })).toBe(
      "You can't approve bills. A GM, finance or the owner approves it.",
    )
  })
})
