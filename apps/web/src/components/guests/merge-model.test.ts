import type { MergeSide } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { defaultChoices, mergeFieldsFor, mergeFieldValue, profileChoiceLabel } from './merge-model'

const side = (patch: Partial<MergeSide>): MergeSide => ({
  id: '01930000-0000-7000-8000-000000000001',
  title: null,
  firstName: 'Ama',
  lastName: 'Owusu',
  maskedPhone: '+234 803 ••• 7781',
  maskedEmail: null,
  nationality: 'GH',
  vip: false,
  blacklisted: false,
  lastStay: null,
  stays: 0,
  since: '2026-11-01T09:00:00.000Z',
  preferences: [],
  blacklistReason: null,
  idOnFile: false,
  notes: 0,
  spent: '0.00',
  ...patch,
})

describe('merge choices', () => {
  it('reads each field the way the compare view shows it', () => {
    const a = side({ maskedEmail: 'a•••@guest.example', title: 'Ms' })
    expect(mergeFieldValue(a, 'names')).toBe('Ama Owusu')
    expect(mergeFieldValue(a, 'email')).toBe('a•••@guest.example')
    expect(mergeFieldValue(side({}), 'email')).toBe('')
    expect(mergeFieldValue(a, 'title')).toBe('Ms')
  })

  it('sends kept or other per field, whichever profile is kept', () => {
    const chosen = { title: 'a', names: 'a', phone: 'b', email: 'b', nationality: 'a' } as const
    expect(mergeFieldsFor('a', chosen)).toEqual({
      title: 'kept',
      names: 'kept',
      phone: 'other',
      email: 'other',
      nationality: 'kept',
    })
    expect(mergeFieldsFor('b', chosen)).toEqual({
      title: 'other',
      names: 'other',
      phone: 'kept',
      email: 'kept',
      nationality: 'other',
    })
  })
})

describe('merge defaults (D48)', () => {
  it("starts on the other profile's email when the kept one has none", () => {
    const a = side({ maskedEmail: null })
    const b = side({ maskedEmail: 'a•••@guest.example' })
    expect(defaultChoices(a, b, 'a')).toMatchObject({ email: 'b', phone: 'a', names: 'a' })
  })

  it("keeps the kept profile's value when both have one", () => {
    const a = side({ maskedEmail: 'x•••@guest.example' })
    const b = side({ maskedEmail: 'a•••@guest.example' })
    expect(defaultChoices(a, b, 'b').email).toBe('b')
  })
})

describe('profile to keep labels (D48)', () => {
  it('shows only the name when the names differ', () => {
    expect(profileChoiceLabel(side({ firstName: 'Kwame' }), side({}))).toBe('Kwame Owusu')
  })

  it('tells same-named profiles apart by their last stay', () => {
    const stayed = side({
      lastStay: {
        hotelName: 'Kora Victoria Island',
        arrival: '2026-12-20',
        departure: '2026-12-23',
      },
    })
    expect(profileChoiceLabel(stayed, side({}))).toBe('Ama Owusu · last stay 20 Dec 2026')
    expect(profileChoiceLabel(side({}), stayed)).toBe('Ama Owusu · no stays')
  })

  it('falls back to the contact, then to when the profile was added', () => {
    const withEmail = side({ maskedEmail: 'a•••@guest.example' })
    expect(profileChoiceLabel(withEmail, side({}))).toBe('Ama Owusu · with phone and email')
    const later = side({ since: '2026-11-01T15:30:00.000Z' })
    expect(profileChoiceLabel(later, side({}))).toBe('Ama Owusu · added 1 Nov 2026, 16:30')
  })
})
