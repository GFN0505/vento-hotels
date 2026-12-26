import { dec } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { bookedLabel, showsRounding } from './format'

// VI-2612-0996 (bug report P3-7): room, service charge and tax add up to ₦230,000.02 against a
// total of ₦230,000.00, so the nights table needs its Rounding column to tie out.
const night = (net: string, taxes: string, rounding: string) => ({
  net,
  taxes,
  rounding,
  gross: dec(net).plus(taxes).plus(rounding).toFixed(2),
})

describe('When a reservation was booked', () => {
  const now = new Date('2026-12-26T12:00:00Z')
  it("is the hotel's date and time, naming only another year", () => {
    expect(bookedLabel('2026-12-26T15:09:00Z', 'Africa/Lagos', now)).toBe('26 Dec, 16:09')
    expect(bookedLabel('2025-03-12T08:10:00Z', 'Africa/Lagos', now)).toBe('12 Mar 2025, 09:10')
  })
  it('takes the year from the hotel’s clock, not UTC', () => {
    expect(bookedLabel('2025-12-31T23:30:00Z', 'Africa/Lagos', now)).toBe('1 Jan, 00:30')
  })
})

describe('Rounding on the reservation page', () => {
  it('shows the rounding column when the nights leave kobo over', () => {
    const nights = [night('95238.10', '19761.91', '-0.01'), night('95238.10', '19761.91', '-0.01')]
    const gross = nights.reduce((sum, n) => sum.plus(n.gross), dec('0'))
    expect(gross.toFixed(2)).toBe('230000.00')
    expect(showsRounding({ nights, totals: { rounding: '-0.02' } })).toBe(true)
  })

  it('shows it when nights cancel each other out, so each night still adds up', () => {
    const nights = [night('100', '20', '0.01'), night('100', '20', '-0.01')]
    expect(showsRounding({ nights, totals: { rounding: '0.00' } })).toBe(true)
  })

  it('leaves it out when nothing was rounded', () => {
    expect(
      showsRounding({ nights: [night('100', '20', '0.00')], totals: { rounding: '0.00' } }),
    ).toBe(false)
  })
})
