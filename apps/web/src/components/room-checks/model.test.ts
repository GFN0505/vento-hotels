import type { DueChecks } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { Queued } from '../../offline/outbox-rules'
import { floorsOf, leftOf, timesWords, toDo } from './model'

const hotel = { id: 'h1', name: 'Kora Victoria Island', timeZone: 'Africa/Lagos' }
const rooms = [
  { id: 'r1', number: '401' },
  { id: 'r2', number: '402' },
]
const data = (late: boolean): DueChecks => ({
  hotel,
  times: ['10:00', '16:00', '22:00'],
  slot: { date: '2026-12-06', time: '10:00', late },
  floors: [
    { floor: 4, rooms, sent: null },
    { floor: 5, rooms, sent: { byName: 'Grace Akpan', at: '2026-12-06T09:05:00.000Z' } },
    { floor: 6, rooms, sent: null },
  ],
})
const queued = (floor: number, state: Queued['state'] = 'waiting'): Queued => ({
  kind: 'roomChecks.submit',
  state,
  memberId: 'm1',
  label: `Room check · floor ${floor} · 10:00`,
  input: {
    idempotencyKey: `k${floor}`,
    propertyId: 'h1',
    floor,
    date: '2026-12-06',
    time: '10:00',
    checkedAt: '2026-12-06T09:01:00.000Z',
    marks: [{ roomId: 'r1', found: 'vacant' }],
  },
})

describe('room checks on the phone', () => {
  it('reads each floor as due, late, sent or saved on this device', () => {
    expect(floorsOf(data(false), []).map((f) => f.state)).toEqual(['due', 'sent', 'due'])
    const shown = floorsOf(data(true), [queued(6)])
    expect(shown.map((f) => f.state)).toEqual(['late', 'sent', 'saved'])
    expect(toDo(shown).map((f) => f.floor)).toEqual([4])
    // A check the server refused is back to do.
    expect(floorsOf(data(true), [queued(6, 'attention')])[2]?.state).toBe('late')
  })

  it('has nothing due before the first check time', () => {
    expect(floorsOf({ ...data(false), slot: null }, [])).toEqual([])
  })

  it('counts the rooms left and says the times', () => {
    expect(leftOf(rooms, { r1: 'occupied' })).toBe(1)
    expect(leftOf(rooms, { r1: 'occupied', r2: 'vacant' })).toBe(0)
    expect(timesWords(['10:00', '16:00', '22:00'])).toBe('10:00, 16:00 and 22:00')
    expect(timesWords(['10:00'])).toBe('10:00')
  })
})
