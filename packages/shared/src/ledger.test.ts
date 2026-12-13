import { describe, expect, it } from 'vitest'
import {
  addMonths,
  HOTEL_CHART,
  journalLineInputSchema,
  journalNumber,
  journalTotals,
  lockedWords,
  monthLastDay,
} from './ledger.ts'

describe('journal totals', () => {
  it('adds typed lines exactly and says when they balance', () => {
    const totals = journalTotals([
      { debit: '0.1', credit: '' },
      { debit: '0.2', credit: '' },
      { debit: '', credit: '0.30' },
    ])
    expect(totals).toEqual({ debit: '0.30', credit: '0.30', difference: '0.00', balanced: true })
  })

  it('names the difference, and an empty journal is not balanced', () => {
    expect(
      journalTotals([
        { debit: '3250000', credit: '' },
        { debit: '', credit: '3249000' },
      ]),
    ).toMatchObject({ difference: '1000.00', balanced: false })
    expect(journalTotals([]).balanced).toBe(false)
  })
})

describe('journal lines', () => {
  const line = {
    accountId: '0190d6c4-8b1e-7c1a-9d2e-3f4a5b6c7d8e',
    propertyId: null,
    department: null,
    memo: null,
  }
  it('takes a debit or a credit, never both or neither', () => {
    expect(journalLineInputSchema.safeParse({ ...line, debit: '10', credit: '' }).success).toBe(
      true,
    )
    expect(journalLineInputSchema.safeParse({ ...line, debit: '10', credit: '5' }).success).toBe(
      false,
    )
    expect(journalLineInputSchema.safeParse({ ...line, debit: '', credit: '' }).success).toBe(false)
  })
})

describe('numbers and months', () => {
  it('numbers per company, year and month', () => {
    expect(journalNumber('KHL', '2026-11-30', 7)).toBe('JE-KHL-26-11-0007')
  })
  it('knows month ends, leap years and year turns', () => {
    expect(monthLastDay('2028-02')).toBe('2028-02-29')
    expect(monthLastDay('2026-11')).toBe('2026-11-30')
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2027-01', -1)).toBe('2026-12')
    expect(lockedWords('2026-10')).toBe('October 2026 is locked. Ask the owner to reopen it.')
  })
})

describe('the seeded chart', () => {
  it('has unique 4-digit numbers and one account per ledger role', () => {
    const numbers = HOTEL_CHART.map((a) => a.number)
    expect(new Set(numbers).size).toBe(numbers.length)
    expect(numbers.every((n) => /^\d{4}$/.test(n))).toBe(true)
    const roles = HOTEL_CHART.flatMap((a) => (a.role ? [a.role] : []))
    expect(new Set(roles).size).toBe(roles.length)
    expect(roles.sort()).toEqual([
      'city_ledger_control',
      'deposits_control',
      'guest_ledger',
      'retained_earnings',
      'suspense',
    ])
  })
})
