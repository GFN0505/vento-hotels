// The signs of a return (spec "Exact formulas"): a liability is credits − debits, input VAT is
// debits − credits, net VAT is output − input and only a positive figure is to pay; due dates clamp
// to the month's last day; the status ladder.
import { describe, expect, it } from 'vitest'
import {
  assetFigure,
  dueDateOf,
  liabilityFigure,
  parseReturnKey,
  returnLabel,
  statusOf,
  toPayOf,
  vatFigures,
} from './tax-returns.ts'

describe('tax return formulas', () => {
  it('signs a liability as credits − debits and input VAT as debits − credits', () => {
    expect(liabilityFigure('75000', '5000')).toBe('70000.00')
    expect(liabilityFigure('5000', '75000')).toBe('-70000.00')
    expect(assetFigure('7500', '500')).toBe('7000.00')
  })

  it('nets VAT as output − input; a credit is not to pay', () => {
    expect(vatFigures('70000', '7500')).toEqual({
      output: '70000.00',
      input: '7500.00',
      net: '62500.00',
      toPay: '62500.00',
      credit: null,
    })
    expect(vatFigures('1000', '1500.50')).toMatchObject({
      net: '-500.50',
      toPay: '0.00',
      credit: '500.50',
    })
    expect(toPayOf('0.004')).toBe('0.00')
  })

  it('clamps a due day to the end of a short month', () => {
    expect(dueDateOf('2026-10', 21)).toBe('2026-11-21')
    expect(dueDateOf('2026-01', 30)).toBe('2026-02-28')
    expect(dueDateOf('2026-12', 31)).toBe('2027-01-31')
  })

  it('reads return keys and names authorities', () => {
    expect(parseReturnKey('consumption_tax:LA')).toEqual({ kind: 'consumption_tax', scope: 'LA' })
    expect(parseReturnKey('vat:lagos')).toBeNull()
    expect(returnLabel('wht', 'NRS')).toBe('WHT deducted · NRS')
  })

  it('moves open → overdue, filed → part paid → paid, and ₦0 to nothing to pay', () => {
    const base = { dueDate: '2026-11-21', today: '2026-11-20', toPay: '100', paid: '0' }
    expect(statusOf({ ...base, filed: false })).toBe('open')
    expect(statusOf({ ...base, filed: false, today: '2026-11-22' })).toBe('overdue')
    expect(statusOf({ ...base, filed: true })).toBe('filed')
    expect(statusOf({ ...base, filed: true, paid: '40' })).toBe('part_paid')
    expect(statusOf({ ...base, filed: true, paid: '100' })).toBe('paid')
    expect(statusOf({ ...base, filed: true, toPay: '0' })).toBe('nothing_to_pay')
  })
})
