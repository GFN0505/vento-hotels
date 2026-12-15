// Stage 5 brick 9: how big a stock count is, and the count's input rules.
import { describe, expect, it } from 'vitest'
import { countSizes, submitStockCountSchema } from './stores.ts'

describe('countSizes', () => {
  it('takes the shortages when overages would net them under the limit', () => {
    expect(countSizes(['-126000.00', '130000.00'])).toEqual({
      short: '126000.00',
      over: '130000.00',
      net: '4000.00',
      size: '126000.00',
    })
  })

  it('takes the net when the count is all over, and zero when nothing differs', () => {
    expect(countSizes(['1950.00']).size).toBe('1950.00')
    expect(countSizes(['-0.13']).size).toBe('0.13')
    expect(countSizes([])).toEqual({ short: '0.00', over: '0.00', net: '0.00', size: '0.00' })
  })
})

describe('submitStockCountSchema', () => {
  const base = {
    storeId: '01a279d2-d5b5-7648-944d-dc1ed10da271',
    pin: '1234',
    idempotencyKey: '01a279d2-d5b5-7648-944d-dc1ed10da272',
  }
  it('refuses the same item twice', () => {
    const item = '01a279d2-d5b5-7648-944d-dc1ed10da273'
    const parsed = submitStockCountSchema.safeParse({
      ...base,
      lines: [
        { storeItemId: item, counted: '1' },
        { storeItemId: item, counted: '2' },
      ],
    })
    expect(parsed.success).toBe(false)
    expect(JSON.stringify(parsed.error?.issues)).toContain('Each item can be counted once.')
  })
})
