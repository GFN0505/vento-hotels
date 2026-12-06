// My rooms on the phone: the outbox laid over the server's list, the summary, the next room and the
// words for each room (spec: stage-2-attendant-rooms.md).
import type { MyRooms, ShiftRoom } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { Queued } from '@/offline/outbox-rules'
import { nextRoom, roomLine, summaryOf, withQueued } from './my-rooms-model'

const room = (number: string, facts: Partial<ShiftRoom> = {}): ShiftRoom => ({
  assignmentId: `a-${number}`,
  roomId: `r-${number}`,
  number,
  floor: Number(number.slice(0, 1)),
  roomTypeName: 'Deluxe King',
  credits: '1.0',
  status: 'pending',
  housekeepingStatus: 'dirty',
  occupancy: 'stayover',
  arrivalToday: false,
  vip: false,
  outOfOrder: false,
  startedAt: null,
  doneAt: null,
  dndAt: null,
  checklist: { kind: 'stayover', items: ['Make bed'] },
  group: 'stayover',
  sentBack: null,
  ...facts,
})

const data = (rooms: ShiftRoom[]): MyRooms => ({
  hotel: {
    id: 'h',
    name: 'Kora Victoria Island',
    businessDate: '2026-11-25',
    timeZone: 'Africa/Lagos',
  },
  attendant: { id: 'm', name: 'Blessing Udo' },
  rooms,
})

const step = (
  number: string,
  kind: 'start' | 'done' | 'dnd',
  state: 'waiting' | 'attention' = 'waiting',
): Queued => ({
  kind: 'housekeeping.progress',
  input: {
    idempotencyKey: `k-${number}-${kind}`,
    propertyId: 'h',
    assignmentId: `a-${number}`,
    step: kind,
    occurredAt: '2026-11-25T08:05:00.000Z',
  },
  memberId: 'm',
  label: `${number} ${kind}`,
  state,
})

describe('withQueued', () => {
  const list = data([
    room('502', { occupancy: 'arrival', arrivalToday: true, group: 'turn' }),
    room('405', { vip: true }),
    room('401'),
  ])

  it('shows a Start, Done or DND waiting on the phone at once, in the same order as the server', () => {
    const shown = withQueued(list, [step('401', 'start')])
    expect(shown.map((r) => r.number)).toEqual(['401', '502', '405'])
    expect(shown[0]).toMatchObject({ status: 'in_progress', group: 'cleaning', saved: true })
    const done = withQueued(list, [step('401', 'start'), step('401', 'done'), step('405', 'dnd')])
    expect(done.map((r) => [r.number, r.group])).toEqual([
      ['502', 'turn'],
      ['405', 'dnd'],
      ['401', 'done'],
    ])
  })

  it('ignores refused steps and steps that no longer apply', () => {
    const shown = withQueued(list, [step('401', 'start', 'attention'), step('405', 'done')])
    expect(shown.find((r) => r.number === '401')).toMatchObject({ status: 'pending', saved: false })
    // Done straight from pending is allowed, as on the server.
    expect(shown.find((r) => r.number === '405')).toMatchObject({ status: 'done', saved: true })
    const already = data([room('401', { status: 'inspected', group: 'done' })])
    expect(withQueued(already, [step('401', 'start')])[0]).toMatchObject({ saved: false })
  })
})

describe('summary and words', () => {
  it('counts done, inspected and rush, and finds the next room', () => {
    const rooms = withQueued(
      data([
        room('502', { occupancy: 'arrival', arrivalToday: true, group: 'turn' }),
        room('404', { status: 'inspected', group: 'done', housekeepingStatus: 'inspected' }),
        room('403', { status: 'done', group: 'done', housekeepingStatus: 'clean' }),
      ]),
      [],
    )
    expect(summaryOf(rooms)).toMatchObject({ total: 3, done: 2, inspected: 1, waiting: 1, rush: 1 })
    expect(nextRoom(rooms, 'a-502')).toBeUndefined()
    expect(nextRoom(rooms, 'a-404')?.number).toBe('502')
  })

  it('says what kind of clean each room is', () => {
    const tz = 'Africa/Lagos'
    expect(
      roomLine(room('502', { occupancy: 'arrival', arrivalToday: true, group: 'turn' }), tz),
    ).toBe('Vacant · arrival today · Deluxe King')
    expect(roomLine(room('504', { occupancy: 'due_out', group: 'guest_in' }), tz)).toBe(
      'Due out · guest still in · Deluxe King',
    )
    expect(roomLine(room('405', { vip: true }), tz)).toBe('Stayover · VIP · Deluxe King')
    expect(roomLine(room('402', { dndAt: '2026-11-25T08:40:00.000Z', group: 'dnd' }), tz)).toBe(
      'Do not disturb · 09:40 · Deluxe King',
    )
  })
})

describe('a room sent back by an inspection', () => {
  it('reads what was wrong first, and Start takes it back to cleaning', () => {
    const sent = room('404', {
      occupancy: 'vacant',
      status: 'reclean',
      group: 'reclean',
      sentBack: {
        items: ['Bathroom: clean and restock'],
        note: 'Hair in shower drain.',
        by: 'Grace Akpan',
        at: '2026-11-25T10:55:00.000Z',
        times: 1,
      },
    })
    expect(roomLine(sent, 'Africa/Lagos')).toBe(
      'Sent back · Bathroom: clean and restock · Hair in shower drain. · Deluxe King',
    )
    const shown = withQueued(data([room('405'), sent]), [step('404', 'start')])
    expect(shown[0]).toMatchObject({ number: '404', group: 'cleaning', saved: true })
  })
})
