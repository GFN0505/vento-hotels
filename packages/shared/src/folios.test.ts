import { describe, expect, it } from 'vitest'
import {
  balanceWords,
  DESK_CHARGES,
  depositAgeBand,
  dueAtCheckOut,
  folioBalance,
  folioLabel,
  foreignCash,
  foreignToCover,
  maskReference,
  rrnSchema,
  transferReferenceSchema,
} from './folios.ts'

describe('folio money', () => {
  it('sums postings to the kobo, charges positive and payments negative', () => {
    expect(folioBalance([{ gross: '8000.00' }, { gross: '6500.00' }, { gross: '-14500.00' }])).toBe(
      '0.00',
    )
    expect(folioBalance([{ gross: '0.10' }, { gross: '0.20' }])).toBe('0.30')
  })

  it("adds the nights still to post to what's due at check-out", () => {
    expect(dueAtCheckOut('14500.00', [{ gross: '150000.00' }, { gross: '150000.00' }])).toBe(
      '314500.00',
    )
  })

  it('applies foreign cash up to what is owed and gives the rest back in naira', () => {
    expect(foreignCash({ amount: '10', rate: '1620', owed: '14500' })).toEqual({
      worthNgn: '16200.00',
      appliedNgn: '14500.00',
      changeNgn: '1700.00',
    })
    // A deposit: nothing owed, all of it is credit.
    expect(foreignCash({ amount: '10', rate: '1620', owed: '0' }).changeNgn).toBe('0.00')
    expect(foreignCash({ amount: '0.33', rate: '1620.55', owed: '9999' }).worthNgn).toBe('534.78')
  })

  it('converts what is owed into foreign cash that covers it, in whole notes', () => {
    // Fix brief D1: ₦140,000.00 at ₦1,620/$ is $87 (86.42 rounded up), never $140,000.
    expect(foreignToCover({ owedNgn: '140000.00', rate: '1620' })).toBe('87.00')
    expect(foreignToCover({ owedNgn: '16200.00', rate: '1620' })).toBe('10.00')
    // Bug report P3-1: ₦15,000.00 is $10, not $9.26; the guest gets ₦1,200.00 change in naira.
    expect(foreignToCover({ owedNgn: '15000.00', rate: '1620' })).toBe('10.00')
    expect(foreignCash({ amount: '10', rate: '1620', owed: '15000.00' })).toMatchObject({
      appliedNgn: '15000.00',
      changeNgn: '1200.00',
    })
    // Rounded up, so the guest never leaves naira owed: $62 covers ₦100,010.00.
    expect(foreignToCover({ owedNgn: '100010.00', rate: '1620' })).toBe('62.00')
    const covered = foreignCash({ amount: '62', rate: '1620', owed: '100010.00' })
    expect(covered).toMatchObject({ appliedNgn: '100010.00', changeNgn: '430.00' })
    expect(foreignToCover({ owedNgn: '0.00', rate: '1620' })).toBeNull()
    expect(foreignToCover({ owedNgn: '-500.00', rate: '1620' })).toBeNull()
  })

  it('words a balance as owed, settled or credit', () => {
    expect(balanceWords('0.00')).toEqual({ tone: 'settled', text: 'Settled' })
    expect(balanceWords('-38000').text).toBe('Credit ₦38,000.00')
  })

  it('ages deposits into bands', () => {
    expect([depositAgeBand(0), depositAgeBand(31), depositAgeBand(91)]).toEqual([
      'recent',
      'aging',
      'old',
    ])
  })
})

describe('references and labels', () => {
  it('takes a 12-digit RRN and a 6–40 character session reference', () => {
    expect(rrnSchema.safeParse('4120 3887 7195').success).toBe(true)
    expect(rrnSchema.safeParse('41203887719').success).toBe(false)
    expect(transferReferenceSchema.parse('1000-0425 1124abc')).toBe(
      '1000042511 24ABC'.replace(' ', ''),
    )
    expect(transferReferenceSchema.safeParse('12345').success).toBe(false)
  })

  it('masks long references', () => {
    expect(maskReference('100004251124991234')).toBe('100004…1234')
    expect(maskReference('LDR-1882')).toBe('LDR-1882')
  })

  it('names folios and keeps each desk charge with its department and tax category', () => {
    expect(folioLabel('A', null)).toBe('Folio A · Guest')
    expect(folioLabel('B', 'Lumière SARL')).toBe('Folio B · Lumière SARL')
    expect(DESK_CHARGES.laundry).toMatchObject({ department: 'laundry', category: 'laundry' })
    expect(DESK_CHARGES.late_check_out.category).toBe('accommodation')
  })
})
