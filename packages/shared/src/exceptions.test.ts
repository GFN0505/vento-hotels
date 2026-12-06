import { describe, expect, it } from 'vitest'
import { durationWords, followUpWords, remadeWords, shortStayWords } from './exceptions.ts'
import { ALARM_WORDS } from './owner-report.ts'

describe('quick turn and follow-up words', () => {
  it('says how long a stay lasted', () => {
    expect(durationWords(170 * 60)).toBe('2 h 50 min')
    expect(durationWords(45 * 60 + 30)).toBe('45 min')
    expect(durationWords(3 * 3600)).toBe('3 h')
  })

  it('states the facts of a short stay and a re-made room, never a judgement', () => {
    const stay = shortStayWords({
      room: '304',
      seconds: 170 * 60,
      roomCharges: '120000.00',
      taxes: '22040.82',
      nights: 1,
      refunded: '0.00',
    })
    expect(stay).toBe(
      'Room 304 checked out 2 h 50 min after check-in. Charged ₦120,000.00 (full night), taxes included. No refund.',
    )
    const room = remadeWords({
      room: '412',
      cleanedAt: new Date('2026-11-25T09:20:00Z'),
      cleanedBy: 'Blessing Okon',
      readyStatus: 'inspected',
      readySince: new Date('2026-11-24T15:05:00Z'),
      readyBy: 'Grace Adeyemi',
      timeZone: 'Africa/Lagos',
    })
    expect(room).toBe(
      'Room 412 cleaned at 10:20 by Blessing Okon. It showed vacant and inspected since 24 Nov 16:05 (Grace) with no check-out.',
    )
    for (const word of ALARM_WORDS) expect(`${stay} ${room}`.toLowerCase()).not.toContain(word)
  })

  it('reads a follow-up as the report row shows it', () => {
    const at = '2026-11-26T06:01:00Z'
    expect(followUpWords({ state: 'asked', name: 'Tunde Bello', at }, 'Africa/Lagos')).toBe(
      'Asked Tunde · 07:01',
    )
    expect(followUpWords({ state: 'reviewed', name: 'Adaeze Okafor', at }, 'Africa/Lagos')).toBe(
      'Reviewed by Adaeze · 07:01',
    )
  })
})
