import { describe, expect, it } from 'vitest'
import { submitRoomCheckInputSchema } from './contracts/room-checks.ts'
import { instantAt } from './dates.ts'
import {
  checkTimesSchema,
  currentSlot,
  discrepancyWords,
  lateWords,
  nightAt,
  openDiscrepanciesWords,
  sentWords,
  submitWords,
} from './room-checks.ts'

const LAGOS = 'Africa/Lagos'
const at = (time: string) => instantAt('2026-12-06', time, LAGOS)
const TIMES = ['10:00', '16:00', '22:00']

describe('check times', () => {
  it('keeps 1–6 unique HH:MM times, sorted', () => {
    expect(checkTimesSchema.parse(['22:00', '10:00'])).toEqual(['10:00', '22:00'])
    expect(checkTimesSchema.safeParse([]).success).toBe(false)
    expect(checkTimesSchema.safeParse(['10:00', '10:00']).success).toBe(false)
    expect(checkTimesSchema.safeParse(['9:00']).success).toBe(false)
    expect(checkTimesSchema.safeParse(['24:00']).success).toBe(false)
    expect(
      checkTimesSchema.safeParse(Array.from({ length: 7 }, (_, i) => `1${i}:00`)).success,
    ).toBe(false)
  })
})

describe('currentSlot', () => {
  it('is due from its time, late 30 minutes after, until the next time', () => {
    expect(currentSlot(TIMES, at('09:59'), LAGOS)).toBeNull()
    expect(currentSlot(TIMES, at('10:00'), LAGOS)).toEqual({
      date: '2026-12-06',
      time: '10:00',
      late: false,
    })
    expect(currentSlot(TIMES, at('10:29'), LAGOS)?.late).toBe(false)
    expect(currentSlot(TIMES, at('10:30'), LAGOS)?.late).toBe(true)
    // Once 16:00 starts, 10:00 is missed and 16:00 is due.
    expect(currentSlot(TIMES, at('16:05'), LAGOS)).toEqual({
      date: '2026-12-06',
      time: '16:00',
      late: false,
    })
    expect(currentSlot(TIMES, at('23:59'), LAGOS)?.time).toBe('22:00')
  })

  it('reads the wall clock in the hotel time zone', () => {
    // 09:30 UTC is 10:30 in Lagos.
    expect(currentSlot(TIMES, new Date('2026-12-06T09:30:00Z'), LAGOS)).toEqual({
      date: '2026-12-06',
      time: '10:00',
      late: true,
    })
  })
})

describe('nightAt', () => {
  it('is last night before the check-out time, tonight from it', () => {
    expect(nightAt(at('10:00'), LAGOS, '12:00')).toBe('2026-12-05')
    expect(nightAt(at('12:00'), LAGOS, '12:00')).toBe('2026-12-06')
    expect(nightAt(at('22:00'), LAGOS, '12:00:00')).toBe('2026-12-06')
  })
})

describe('words', () => {
  it('says what the spec says, and never skipper or sleeper to the checker', () => {
    expect(sentWords(14, 1)).toBe('Room check sent · 14 rooms · 1 difference')
    expect(sentWords(12, 0)).toBe('Room check sent · 12 rooms')
    expect(submitWords(5)).toBe('Submit room check · 5 left')
    expect(submitWords(0)).toBe('Submit room check')
    expect(lateWords('10:00', 4)).toBe('10:00 room check not done · floor 4')
    expect(
      discrepancyWords({
        kind: 'skipper',
        roomNumber: '406',
        slot: '10:00',
        checkedByName: 'Blessing Udo',
      }),
    ).toBe('Room 406 · shown vacant, found used at 10:00 (attendant: Blessing Udo)')
    expect(
      discrepancyWords({ kind: 'sleeper', roomNumber: '318', slot: '16:00', checkedByName: 'Ada' }),
    ).toBe('Room 318 · shown occupied, found empty at 16:00 (attendant: Ada)')
    expect(openDiscrepanciesWords(2)).toBe('2 room discrepancies not resolved')
  })
})

describe('submitRoomCheckInputSchema', () => {
  it('refuses a room marked twice', () => {
    const base = {
      idempotencyKey: '0193a5f0-0000-7000-8000-000000000001',
      propertyId: '0193a5f0-0000-7000-8000-000000000002',
      floor: 4,
      date: '2026-12-06',
      time: '10:00',
      checkedAt: '2026-12-06T09:05:00.000Z',
    }
    const room = '0193a5f0-0000-7000-8000-000000000003'
    expect(
      submitRoomCheckInputSchema.safeParse({
        ...base,
        marks: [
          { roomId: room, found: 'vacant' },
          { roomId: room, found: 'occupied' },
        ],
      }).success,
    ).toBe(false)
    expect(
      submitRoomCheckInputSchema.safeParse({ ...base, marks: [{ roomId: room, found: 'vacant' }] })
        .success,
    ).toBe(true)
  })
})
