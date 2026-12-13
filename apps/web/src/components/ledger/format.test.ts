import { describe, expect, it } from 'vitest'
import { companyLine, footerWords, monthName } from './format'

describe('ledger words', () => {
  it('says when a journal balances, and by how much it does not', () => {
    expect(
      footerWords([
        { debit: '3250000', credit: '' },
        { debit: '', credit: '3250000' },
      ]).words,
    ).toBe('Balanced')
    expect(
      footerWords([
        { debit: '3250000', credit: '' },
        { debit: '', credit: '3249000' },
      ]).words,
    ).toBe('Debits and credits differ by ₦1,000.00.')
    expect(footerWords([{ debit: '', credit: '' }]).words).toBe('Enter the amounts')
  })

  it('names the company, its hotels and the month', () => {
    expect(
      companyLine({
        name: 'Kora Hospitality Ltd',
        hotels: [{ name: 'Kora Victoria Island' }, { name: 'Kora Ikeja GRA' }],
        latestDate: '2026-11-25',
        lockedThrough: '2026-10',
      }),
    ).toBe('Kora Hospitality Ltd · Victoria Island and Ikeja GRA · November 2026 open')
    expect(monthName('2026-10')).toBe('October 2026')
  })
})
