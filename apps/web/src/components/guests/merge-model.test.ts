import type { MergeSide } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { mergeFieldsFor, mergeFieldValue } from './merge-model'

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
