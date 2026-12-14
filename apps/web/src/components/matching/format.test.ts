import { describe, expect, it } from 'vitest'
import { confidenceTone, previewSummary, resultSummary, selectionCheck, when } from './format'

describe('matching words', () => {
  it('counts the preview and the result as the spec writes them', () => {
    expect(
      previewSummary({
        kind: 'bank_statement',
        counts: {
          rows: 9,
          credits: 6,
          debits: 1,
          moneyOut: 0,
          declined: 0,
          duplicates: 1,
          problems: 1,
        },
      }),
    ).toBe(
      '9 rows · 6 credits to import · 1 debit skipped · 1 line already imported · 1 row to fix',
    )
    // Finance on (Stage 5 brick 7): debits come in as money out.
    expect(
      previewSummary({
        kind: 'bank_statement',
        counts: {
          rows: 9,
          credits: 6,
          debits: 0,
          moneyOut: 1,
          declined: 0,
          duplicates: 1,
          problems: 1,
        },
      }),
    ).toBe('9 rows · 6 credits to import · 1 money out · 1 line already imported · 1 row to fix')
    expect(
      resultSummary({
        imported: 6,
        matched: 1,
        settlements: 2,
        paystack: 1,
        suggestedLines: 2,
        suggestedPayments: 1,
        left: 1,
        moneyOut: 0,
      }),
    ).toBe(
      '1 matched automatically · 2 terminal settlements set aside · 1 Paystack settlement set aside · 2 lines suggested for 1 payment · 1 left to match',
    )
  })

  it('adds up the picked lines and says by how much they differ', () => {
    const transfer = { amount: '300000.00', currency: 'NGN', method: 'bank_transfer' as const }
    const picked = [{ amount: '200000.00', settledAmount: null }]
    expect(selectionCheck(transfer, picked, '0.50')).toEqual({
      total: '200000.00',
      agrees: false,
      difference: '100000.00',
    })
    expect(
      selectionCheck(transfer, [...picked, { amount: '100000.00', settledAmount: null }], '0.50')
        .agrees,
    ).toBe(true)
    const pos = { amount: '183750.00', currency: 'NGN', method: 'pos_terminal' as const }
    expect(
      selectionCheck(pos, [{ amount: '183650.00', settledAmount: '183650.00' }], '0.50').agrees,
    ).toBe(true)
    expect(selectionCheck(pos, [{ amount: '18375.00', settledAmount: null }], '0.50').agrees).toBe(
      false,
    )
  })

  it('labels dates and confidence', () => {
    expect(when('2026-11-25', '10:02:00')).toBe('25 Nov 10:02')
    expect(when('2026-11-25')).toBe('25 Nov')
    expect(confidenceTone('high_reference')).toBe('emerald')
    expect(confidenceTone('high_self')).toBe('amber')
    expect(confidenceTone('medium_split')).toBe('blue')
    expect(confidenceTone('none')).toBe('slate')
  })
})
