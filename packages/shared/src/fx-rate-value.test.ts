import { describe, expect, it } from 'vitest'
import { fxRateValueSchema } from './fx.ts'

describe('fxRateValueSchema', () => {
  it('fails with the rate message on empty or non-numeric text instead of throwing', () => {
    for (const text of ['', '   ', 'abc', '1.2.3']) {
      const result = fxRateValueSchema.safeParse(text)
      expect(result.success).toBe(false)
      expect(result.error?.issues[0]?.message).toBe('Enter the naira rate, like 1620 or 1620.50')
    }
  })

  it('asks for a rate above 0 when it is zero, and keeps four decimals and typed commas', () => {
    expect(fxRateValueSchema.safeParse('0').error?.issues[0]?.message).toBe('Enter a rate above 0')
    expect(fxRateValueSchema.parse('1,620.5')).toBe('1620.5000')
  })
})
