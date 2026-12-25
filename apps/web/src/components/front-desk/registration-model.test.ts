// Paper-first check-in in the form: Finish details later needs only the name; Finish registration
// starts from what the desk already typed (the number kept on the server, never shown).
import type { RegistrationView } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { copiesProblem, missingWords } from './finish-words'
import {
  emptyRegistration,
  foreignShown,
  fromView,
  laterRules,
  problemsOf,
  type Rules,
  toInput,
  withNationality,
} from './registration-model'

const rules: Rules = {
  lead: { required: ['address', 'id_number', 'id_document'], optional: ['date_of_birth'] },
  foreign: { required: ['visa_type'], optional: ['occupation'] },
}

const view: RegistrationView = {
  id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  lead: true,
  cardNumber: 'KVI-2026-000412',
  guestId: null,
  title: 'Mr',
  firstName: 'Emeka',
  lastName: 'Okoro',
  nationality: 'NG',
  dateOfBirth: null,
  addressLine: '12 Allen Avenue',
  addressCity: null,
  addressRegion: null,
  addressCountry: 'NG',
  purpose: null,
  vehiclePlate: null,
  occupation: null,
  idType: 'nin',
  idNumberMasked: '•••••••9012',
  idCountry: null,
  idExpiry: null,
  visaType: null,
  visaTypeText: null,
  visaNumberMasked: null,
  visaValidUntil: null,
  entryDate: null,
  portOfEntry: null,
  portOfEntryText: null,
  arrivingFrom: null,
  nextDestination: null,
  idDocument: null,
  businessDate: '2026-12-25',
  byName: 'Chiamaka Eze',
  createdAt: '2026-12-25T07:40:00.000Z',
}

describe('nationality not given when they booked (B6)', () => {
  const form = emptyRegistration({ firstName: 'Ada', lastName: 'Okafor', nationality: null })

  it('is asked, even when finishing later, and assumes nothing', () => {
    expect(problemsOf(form, laterRules(rules)).nationality).toBe('Choose a nationality')
    expect(foreignShown(form)).toBe(false)
    expect(form).toMatchObject({ nationality: '', idType: '', addressCountry: '' })
  })

  it('opens the right section once chosen', () => {
    const ng = withNationality(form, 'NG')
    expect(ng).toMatchObject({ idType: '', addressCountry: 'NG', visaType: '' })
    const gb = withNationality(form, 'GB')
    expect(gb).toMatchObject({ idType: 'passport', idCountry: 'GB', addressCountry: 'GB' })
    expect(foreignShown(gb)).toBe(true)
  })
})

describe('Finish details later', () => {
  it('keeps every field on the form but requires none of them', () => {
    const later = laterRules(rules)
    expect(later.lead.required).toEqual([])
    expect(later.foreign.required).toEqual([])
    expect(later.lead.optional).toEqual(
      expect.arrayContaining(['address', 'id_number', 'id_document', 'date_of_birth']),
    )
    expect(later.foreign.optional).toEqual(expect.arrayContaining(['visa_type', 'occupation']))
  })

  it('lets a form with only the name through, and full rules stop it', () => {
    const form = { ...fromView(view), addressLine: '', reuseFrom: '', reusedMasked: '' }
    expect(problemsOf(form, laterRules(rules))).toEqual({})
    expect(Object.keys(problemsOf(form, rules)).length).toBeGreaterThan(0)
  })
})

describe('Finish registration', () => {
  it('prefills from what was typed and keeps the number on the server', () => {
    const form = fromView(view)
    expect(form).toMatchObject({
      firstName: 'Emeka',
      lastName: 'Okoro',
      addressLine: '12 Allen Avenue',
      idType: 'nin',
      reuseFrom: view.id,
      reusedMasked: '•••••••9012',
    })
    expect(toInput(form)).toMatchObject({ idNumber: undefined, reuseFrom: view.id })
  })

  it('says what is still to enter, in words', () => {
    expect(missingWords({ since: '', byName: '', missing: ['address', 'id_document'] })).toBe(
      'Home address and ID photo',
    )
    expect(missingWords(null)).toBeNull()
  })
})

describe('Print blank cards', () => {
  it('takes 1 to 50 whole cards', () => {
    expect(copiesProblem('10')).toBeUndefined()
    expect(copiesProblem('50')).toBeUndefined()
    expect(copiesProblem('0')).toBe('Print at least 1 card')
    expect(copiesProblem('51')).toBe('Print 50 cards or fewer at a time')
    expect(copiesProblem('2.5')).toBe('Enter a whole number')
    expect(copiesProblem('')).toBe('Enter a whole number')
  })
})
