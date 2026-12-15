import { describe, expect, it } from 'vitest'
import { cleanBalance, signedLine, signedNaira } from './format'

describe('bank words', () => {
  it('says who signed and when, in Lagos', () => {
    expect(signedLine({ byName: 'Kunle Bello', at: '2026-12-01T23:30:00.000Z' })).toBe(
      'Signed by Kunle Bello, 2 Dec 2026',
    )
  })

  it('reads a typed balance', () => {
    expect(cleanBalance('₦4,392,210.00')).toBe('4392210.00')
    expect(cleanBalance('-1,250.5')).toBe('-1250.5')
    expect(cleanBalance('12.345')).toBeNull()
    expect(signedNaira('-52.50')).toBe('−₦52.50')
  })
})
