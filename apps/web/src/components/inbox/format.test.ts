import { describe, expect, it } from 'vitest'
import { ageWords, firstWord, splitName, statusWords } from './format'

describe('guest inbox words', () => {
  const now = new Date('2026-12-13T12:00:00Z').getTime()

  it('says how long ago a chat moved, shortest first', () => {
    expect(ageWords('2026-12-13T11:59:40Z', now)).toBe('Now')
    expect(ageWords('2026-12-13T11:58:00Z', now)).toBe('2 min')
    expect(ageWords('2026-12-13T09:00:00Z', now)).toBe('3 h')
    expect(ageWords('2026-12-12T10:00:00Z', now)).toBe('Yesterday')
    expect(ageWords('2026-12-09T10:00:00Z', now)).toBe('9 Dec')
  })

  it('reads a failed reply with its reason', () => {
    expect(statusWords({ status: 'failed', reason: 'Message undeliverable' })).toBe(
      'Failed · Message undeliverable',
    )
    expect(statusWords({ status: 'read', reason: null })).toBe('Read')
  })

  it('splits a WhatsApp name for the booking sheet', () => {
    expect(splitName('Ada Okafor')).toEqual({ firstName: 'Ada', lastName: 'Okafor' })
    expect(splitName('Ada')).toEqual({ firstName: 'Ada', lastName: '' })
    expect(splitName(null)).toEqual({ firstName: '', lastName: '' })
    expect(firstWord('+234 803 ••• 4567')).toBe('+234 803 ••• 4567')
  })
})
