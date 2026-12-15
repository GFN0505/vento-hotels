import { describe, expect, it } from 'vitest'
import { countHeadline, quantityOf, signedNaira, signedQuantity, unitCostOf } from './format'

describe('stores words', () => {
  it('reads typed quantities and costs, refusing anything that is not a number', () => {
    expect(quantityOf('12')).toBe('12.000')
    expect(quantityOf('1,250.5')).toBe('1250.500')
    expect(quantityOf('2.1234')).toBeUndefined()
    expect(quantityOf('-1')).toBeUndefined()
    expect(unitCostOf('₦4,800.125')).toBe('4800.1250')
    expect(unitCostOf('abc')).toBeUndefined()
  })

  it('signs differences and values', () => {
    expect(signedQuantity('-2.000', 'kg')).toBe('−2 kg')
    expect(signedQuantity('3.000', 'bottle')).toBe('+3 bottle')
    expect(signedNaira('-9600.00')).toBe('−₦9,600.00')
    expect(signedNaira('1950.00')).toBe('+₦1,950.00')
    expect(signedNaira('0.00')).toBe('₦0.00')
  })

  it('says how a count ended', () => {
    expect(countHeadline({ status: 'posted', total: '-9600.00', approverName: null })).toBe(
      '₦9,600.00 short · posted',
    )
    expect(
      countHeadline({
        status: 'pending_approval',
        total: '-62400.00',
        approverName: 'Tunde Bello',
      }),
    ).toBe('₦62,400.00 short · waiting for Tunde Bello')
    expect(countHeadline({ status: 'cancelled', total: '0.00', approverName: null })).toBe(
      'No difference · cancelled',
    )
    // Without quantity visibility the counter reads the outcome only.
    expect(
      countHeadline({ status: 'pending_approval', total: null, approverName: 'Tunde Bello' }),
    ).toBe('Waiting for Tunde Bello')
    expect(countHeadline({ status: 'posted', total: null, approverName: null })).toBe(
      'Count posted',
    )
  })
})
