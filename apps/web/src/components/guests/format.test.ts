import { describe, expect, it } from 'vitest'
import { contactLine, duplicatesLabel, fullName, lastStayLine, staysLabel } from './format'

describe('guest profile words', () => {
  it('names a guest with their title when there is one', () => {
    expect(fullName({ title: 'Mr', firstName: 'Kwame', lastName: 'Mensah' })).toBe(
      'Mr Kwame Mensah',
    )
    expect(fullName({ title: null, firstName: 'Ama', lastName: 'Owusu' })).toBe('Ama Owusu')
  })

  it('reads the last stay with its hotel, or says there is none', () => {
    expect(
      lastStayLine({
        lastStay: { hotelName: 'Kora Ikeja GRA', arrival: '2026-11-25', departure: '2026-11-27' },
      }),
    ).toBe('Kora Ikeja GRA · 25–27 Nov 2026')
    expect(lastStayLine({ lastStay: null })).toBe('No stays yet')
  })

  it('counts stays and duplicates in words', () => {
    expect(staysLabel(1)).toBe('1 stay')
    expect(staysLabel(9)).toBe('9 stays')
    expect(duplicatesLabel(2, false)).toBe('2 possible duplicates')
    expect(duplicatesLabel(100, true)).toBe('100+ possible duplicates')
    expect(contactLine({ maskedPhone: null, maskedEmail: null })).toBe('No contact')
  })
})
