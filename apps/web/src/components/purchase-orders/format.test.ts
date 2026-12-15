import { describe, expect, it } from 'vitest'
import { orderBadge, overToCome, priceOf, unitsWords } from './format'

describe('purchase order words', () => {
  it('names units in the plural only where English does', () => {
    expect(unitsWords('3.000', 'carton')).toBe('3 cartons')
    expect(unitsWords('1.000', 'carton')).toBe('1 carton')
    expect(unitsWords('20.000', 'kg')).toBe('20 kg')
    expect(unitsWords('2.500', 'bag')).toBe('2.5 bags')
  })

  it('reads prices with up to 2 decimals, commas and ₦ allowed', () => {
    expect(priceOf('₦50,000')).toBe('50000.00')
    expect(priceOf('12.5')).toBe('12.50')
    expect(priceOf('1.234')).toBeUndefined()
    expect(priceOf('')).toBeUndefined()
  })

  it('flags a line received above what is still to come', () => {
    expect(overToCome('3.000', '2.000')).toBe(true)
    expect(overToCome('2.000', '2.000')).toBe(false)
    expect(overToCome(undefined, '2.000')).toBe(false)
  })

  it('shows waiting and part received in amber', () => {
    expect(orderBadge('pending_approval')).toEqual({ label: 'Waiting for approval', tone: 'amber' })
    expect(orderBadge('partially_received')).toEqual({ label: 'Part received', tone: 'amber' })
  })
})
