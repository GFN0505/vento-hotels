import { describe, expect, it } from 'vitest'
import { emptyRegistration } from './registration-model'
import {
  clearWalkInDraft,
  saveWalkInDraft,
  type WalkInDraft,
  walkInDraftFor,
} from './walk-in-draft'

const draft = (patch: Partial<WalkInDraft> = {}): WalkInDraft => ({
  hotelId: 'vi',
  arrival: '2026-12-23',
  departure: '2026-12-25',
  adults: 2,
  children: 0,
  typeId: 'queen',
  roomId: '302',
  planId: 'bar',
  restrictionReason: '',
  discount: null,
  phone: '0803 412 7790',
  match: null,
  form: {
    ...emptyRegistration({ firstName: 'Emeka', lastName: 'Okoro', nationality: 'NG' }),
    addressLine: '12 Allen Avenue',
    idType: 'nin',
    idNumber: '12345678901',
    visaNumber: 'V123',
  },
  ...patch,
})

describe('the walk-in draft (P2-9)', () => {
  it('comes back for the same hotel and business date, without the ID or visa number', () => {
    clearWalkInDraft()
    saveWalkInDraft(draft())
    const back = walkInDraftFor('vi', '2026-12-23')
    expect(back?.form.addressLine).toBe('12 Allen Avenue')
    expect(back?.form.idType).toBe('nin')
    expect(back?.form.idNumber).toBe('')
    expect(back?.form.visaNumber).toBe('')
    expect(back?.roomId).toBe('302')
  })

  it("is never another hotel's, nor kept past the night audit", () => {
    clearWalkInDraft()
    saveWalkInDraft(draft())
    expect(walkInDraftFor('ikoyi', '2026-12-23')).toBeUndefined()
    expect(walkInDraftFor('vi', '2026-12-24')).toBeUndefined()
  })

  it('is gone once cleared', () => {
    saveWalkInDraft(draft())
    clearWalkInDraft()
    expect(walkInDraftFor('vi', '2026-12-23')).toBeUndefined()
  })
})
