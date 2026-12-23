// The figures a receipt moves (spec: "Value of a receipt line", "Average cost"): rounded once,
// half-up, with Decimal.
import { describe, expect, it } from 'vitest'
import {
  averageAfter,
  issueQuantity,
  lineValue,
  orderTotal,
  priceProblem,
  toCome,
} from './purchase-orders.ts'

describe('purchase order figures', () => {
  it('values a line once, half-up to kobo, and totals the rounded lines', () => {
    expect(lineValue('1.333', '1000.01')).toBe('1333.01')
    expect(lineValue('0.5', '0.01')).toBe('0.01')
    expect(
      orderTotal([
        { quantity: '3', price: '50000' },
        { quantity: '2', price: '55000' },
      ]),
    ).toBe('260000.00')
  })

  it('turns purchase units into issue units', () => {
    expect(issueQuantity('2', '10')).toBe('20.000')
    expect(issueQuantity('0.5', '24')).toBe('12.000')
  })

  it('averages into stock on hand (Q₀ > 0), rounded once to 4 places', () => {
    expect(averageAfter({ onHand: '25', average: '4800', quantity: '10', value: '50000' })).toEqual(
      { average: '4857.1429', revaluation: '0.00' },
    )
  })

  it('starts from the receipt when nothing is on hand (Q₀ = 0), at price 0 too', () => {
    expect(averageAfter({ onHand: '0', average: '0', quantity: '20', value: '110000' })).toEqual({
      average: '5500.0000',
      revaluation: '0.00',
    })
    expect(averageAfter({ onHand: '0', average: '700', quantity: '6', value: '0' })).toEqual({
      average: '0.0000',
      revaluation: '0.00',
    })
  })

  it('revalues stock issued below zero (Q₀ < 0) at the new cost', () => {
    expect(averageAfter({ onHand: '-4', average: '1000', quantity: '25', value: '30000' })).toEqual(
      {
        average: '1200.0000',
        revaluation: '-800.00',
      },
    )
    expect(averageAfter({ onHand: '-3', average: '1500', quantity: '10', value: '12000' })).toEqual(
      {
        average: '1200.0000',
        revaluation: '900.00',
      },
    )
  })

  it('never shows less than nothing to come', () => {
    expect(toCome('3', '1')).toBe('2.000')
    expect(toCome('3', '4')).toBe('0.000')
  })
})

// D36 (stage-6 test fixes): each wrong price says what is wrong with it.
describe('priceProblem', () => {
  it('names the problem, and accepts kobo', () => {
    expect(priceProblem('100.55')).toBeUndefined()
    expect(priceProblem('')).toBe('Enter the price')
    expect(priceProblem('-5')).toBe("A price can't be below 0")
    expect(priceProblem('100.555')).toBe('Use up to 2 decimal places (kobo)')
  })
})
