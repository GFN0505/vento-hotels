import { describe, expect, it } from 'vitest'
import { cleanAmount, receiptProblem } from './format'

describe('tax words', () => {
  it('reads a typed amount, refusing ₦0.00 and more than 2 decimals', () => {
    expect(cleanAmount('₦3,280,000.00')).toBe('3280000.00')
    expect(cleanAmount('0')).toBeNull()
    expect(cleanAmount('12.345')).toBeNull()
  })

  it('takes a photo or PDF under 5 MB', () => {
    expect(receiptProblem({ type: 'application/pdf', size: 1000 })).toBeNull()
    expect(receiptProblem({ type: 'image/gif', size: 1000 })).toMatch(/JPEG or PNG/)
    expect(receiptProblem({ type: 'image/png', size: 6 * 1024 * 1024 })).toBe(
      'Use a file under 5 MB.',
    )
  })
})
