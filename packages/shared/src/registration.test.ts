import { describe, expect, it } from 'vitest'
import {
  expiredPassportMessage,
  idNumberProblem,
  isEcowas,
  maskIdNumber,
  missingFields,
  passportExpiredBeforeArrival,
  registrationWarnings,
} from './registration.ts'

describe('registration helpers', () => {
  it('masks passports by their ends and national numbers by the last four', () => {
    expect(maskIdNumber('passport', 'a0123 4567')).toBe('A0•••••67')
    expect(maskIdNumber('nin', '12345678901')).toBe('••••••8901')
    expect(maskIdNumber('visa', 'V3307001')).toBe('••••••7001')
    // Same width whatever the length.
    expect(maskIdNumber('passport', 'A0123456789012')).toBe('A0•••••12')
    expect(maskIdNumber('passport', 'AB12')).toBe('•••••••••')
  })

  it('checks ID shapes: 11 digits for a NIN, 4–20 letters, digits or hyphens otherwise', () => {
    expect(idNumberProblem('nin', '1234567890')).toBe('A NIN has 11 digits.')
    expect(idNumberProblem('nin', '12345678901')).toBeNull()
    expect(idNumberProblem('passport', 'A0-12345')).toBeNull()
    expect(idNumberProblem('passport', 'A0!')).not.toBeNull()
  })

  it('knows the ECOWAS list without the three states that left', () => {
    expect(isEcowas('GH')).toBe(true)
    expect(isEcowas('ML')).toBe(false)
    expect(isEcowas('BF')).toBe(false)
  })

  it('treats Not required as the visa number and expiry for ECOWAS citizens', () => {
    expect(
      missingFields(
        { visaType: 'not_required' },
        ['visa_type', 'visa_number', 'visa_valid_until'],
        { hasContact: true },
      ),
    ).toEqual([])
  })

  it('warns, never blocks, about expiring documents', () => {
    expect(
      registrationWarnings(
        { idExpiry: '2026-03-03', visaType: 'business', visaValidUntil: '2026-11-26' },
        { departure: '2026-11-28', today: '2026-11-25' },
      ),
    ).toEqual([
      "Passport expired 3 Mar 2026. Check the guest's travel document.",
      'Visa ends 26 Nov 2026, before departure on 28 Nov.',
    ])
  })

  // Fix brief D53 (decision 0048).
  it('blocks a passport that expired before arrival, and warns only about later dates', () => {
    expect(
      passportExpiredBeforeArrival({ idType: 'passport', idExpiry: '2026-01-01' }, '2026-12-23'),
    ).toBe(true)
    expect(
      passportExpiredBeforeArrival({ idType: 'passport', idExpiry: '2026-12-23' }, '2026-12-23'),
    ).toBe(false)
    expect(
      passportExpiredBeforeArrival({ idType: 'nin', idExpiry: '2026-01-01' }, '2026-12-23'),
    ).toBe(false)
    expect(
      registrationWarnings(
        { idType: 'passport', idExpiry: '2026-01-01' },
        { arrival: '2026-12-23', departure: '2026-12-25', today: '2026-12-23' },
      ),
    ).toEqual([])
    expect(
      registrationWarnings(
        { idType: 'passport', idExpiry: '2026-12-24' },
        { arrival: '2026-12-23', departure: '2026-12-25', today: '2026-12-23' },
      ),
    ).toEqual(['Passport ends 24 Dec 2026, before departure on 25 Dec.'])
    expect(expiredPassportMessage('2026-01-01')).toBe(
      'Passport expired 1 Jan 2026, before arrival.',
    )
  })
})
