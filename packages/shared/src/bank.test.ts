import { describe, expect, it } from 'vitest'
import { reconciliationDifference } from './bank.ts'

describe('reconciliationDifference', () => {
  it('adds money in not yet at the bank and takes off money out not yet at the bank', () => {
    // Bank shows ₦1,000,000.00; a ₦150,000.00 desk transfer is in the books but not yet at the
    // bank; a ₦416,500.00 supplier payment left the books but not yet the bank.
    expect(
      reconciliationDifference({
        closing: '1000000.00',
        moneyIn: '150000.00',
        moneyOut: '416500.00',
        later: '0.00',
        ledger: '733500.00',
      }),
    ).toBe('0.00')
  })

  it('takes off lines the bank shows that Vento records after the month, and leaves what is unexplained', () => {
    expect(
      reconciliationDifference({
        closing: '500000.00',
        moneyIn: '0.00',
        moneyOut: '0.00',
        later: '20000.00',
        ledger: '505000.00',
      }),
    ).toBe('-25000.00')
  })
})
