import { describe, expect, it } from 'vitest'
import {
  emailSearchKey,
  formatPhone,
  guestCorrectionsSchema,
  guestFieldsSchema,
  maskEmail,
  maskPhone,
  normalizePhone,
  phoneSearchKey,
} from './guests.ts'

describe('phone numbers', () => {
  it('stores a Nigerian number typed with 0 as +234', () => {
    expect(normalizePhone('0803 456 4567')).toBe('+2348034564567')
    expect(normalizePhone('2348034564567')).toBe('+2348034564567')
  })
  it('needs the country code for foreign numbers', () => {
    expect(normalizePhone('+44 7700 900123')).toBe('+447700900123')
    expect(normalizePhone('0044 7700 900123')).toBe('+447700900123')
    expect(normalizePhone('7700 900123')).toBeNull()
    expect(normalizePhone('+12')).toBeNull()
  })
  it('masks and formats', () => {
    expect(maskPhone('+2348034564567')).toBe('+234 803 ••• 4567')
    expect(formatPhone('+2348034564567')).toBe('+234 803 456 4567')
    expect(formatPhone('+447700900123')).toBe('+44 7700 900123')
  })
})

describe('phone search (privacy gaps)', () => {
  it('takes the whole number in any usual form, without the +234 or 0 prefix', () => {
    for (const typed of ['0803 456 4567', '+234 803 456 4567', '234-803-456-4567']) {
      expect(phoneSearchKey(typed)).toMatch(/8034564567$/)
    }
    expect(phoneSearchKey('0803 456 4567')).toBe('8034564567')
    expect(phoneSearchKey('00 44 7700 900123')).toBe('447700900123')
  })

  it('takes the last 7 digits or more, keeping a 0 that is part of them', () => {
    expect(phoneSearchKey('456 4567')).toBe('4564567')
    expect(phoneSearchKey('0900123')).toBe('0900123')
  })

  it('refuses fewer than 7 digits and anything with letters', () => {
    for (const typed of ['564567', '0803', '+234 803', 'ada 4564567', '']) {
      expect(phoneSearchKey(typed)).toBeNull()
    }
  })
})

describe('guest fields', () => {
  it('needs a phone or an email', () => {
    const result = guestFieldsSchema.safeParse({ firstName: 'Sarah', lastName: 'Collins' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe(
      'Enter a phone number or an email, so the hotel can reach the guest.',
    )
  })
  it('never guesses a nationality, and normalises the phone', () => {
    expect(
      guestFieldsSchema.parse({
        firstName: 'Ada',
        lastName: 'Obi',
        phone: '08034564567',
        email: '',
      }),
    ).toEqual({ firstName: 'Ada', lastName: 'Obi', phone: '+2348034564567', nationality: null })
  })
})

describe('masking and corrections', () => {
  it('masks an email', () => {
    expect(maskEmail('sarah.collins@example.com')).toBe('s•••@example.com')
  })
  it('takes only what was typed as a correction', () => {
    expect(guestCorrectionsSchema.parse({ phone: '0803 456 4567', email: '' })).toEqual({
      phone: '+2348034564567',
    })
  })
})

describe('email search (privacy gaps)', () => {
  it('takes only a whole address, in lower case', () => {
    expect(emailSearchKey(' Ada.Obi@Example.com ')).toBe('ada.obi@example.com')
    for (const part of ['s', '@example.com', 'ada.obi', 'ada@example', 'ada obi@example.com']) {
      expect(emailSearchKey(part)).toBeNull()
    }
  })
})
