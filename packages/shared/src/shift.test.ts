// The attendant's list order and what a step does on the phone (plan ⚑ 6).
import { describe, expect, it } from 'vitest'
import {
  applyStep,
  inspectionChange,
  isShiftRush,
  orderShiftRooms,
  PROGRESS_STEPS,
  progressChange,
  type RoomWorkStatus,
  type ShiftRoomFacts,
  shiftGroup,
} from './shift.ts'

const room = (number: string, facts: Partial<ShiftRoomFacts> = {}) => ({
  number,
  status: 'pending' as const,
  housekeepingStatus: 'dirty' as const,
  occupancy: 'stayover' as const,
  arrivalToday: false,
  vip: false,
  dndAt: null,
  startedAt: null,
  doneAt: null,
  ...facts,
})

describe('orderShiftRooms', () => {
  it('follows the walkthrough: vacant with an arrival first, guest still in below, VIP stayovers first', () => {
    const list = [
      room('401'),
      room('402'),
      room('403', { occupancy: 'vacant' }),
      room('404', { occupancy: 'vacant' }),
      room('405', { vip: true }),
      room('502', { occupancy: 'arrival', arrivalToday: true }),
      room('503'),
      room('504', { occupancy: 'due_out' }),
    ]
    expect(orderShiftRooms(list).map((r) => r.number)).toEqual([
      '502',
      '403',
      '404',
      '504',
      '405',
      '401',
      '402',
      '503',
    ])
  })

  it('puts the room in progress on top, clean rooms after stayovers, DND by time, done last', () => {
    const list = [
      room('301', { status: 'done', housekeepingStatus: 'clean' }),
      room('302', { dndAt: '2026-11-25T10:00:00.000Z' }),
      room('303', { dndAt: '2026-11-25T09:00:00.000Z' }),
      room('304', { occupancy: 'vacant', housekeepingStatus: 'inspected' }),
      room('305'),
      room('306', { status: 'in_progress' }),
      room('307', { occupancy: 'due_out', arrivalToday: true }),
      room('308', { occupancy: 'due_out' }),
    ]
    expect(orderShiftRooms(list).map((r) => r.number)).toEqual([
      '306',
      '307',
      '308',
      '305',
      '304',
      '303',
      '302',
      '301',
    ])
    expect(shiftGroup(list[3] as ShiftRoomFacts)).toBe('ready')
  })

  it('calls a dirty room with an arrival today a rush', () => {
    expect(isShiftRush(room('502', { occupancy: 'arrival', arrivalToday: true }))).toBe(true)
    expect(isShiftRush(room('502', { arrivalToday: true, housekeepingStatus: 'inspected' }))).toBe(
      false,
    )
  })
})

describe('applyStep', () => {
  const at = '2026-11-25T07:05:00.000Z'
  it('starts a pending or DND room, clearing DND', () => {
    expect(applyStep(room('405', { dndAt: at }), 'start', at)).toMatchObject({
      status: 'in_progress',
      startedAt: at,
      dndAt: null,
    })
    expect(applyStep(room('405', { status: 'done' }), 'start', at)).toBeNull()
  })
  it('finishes a room as clean, and DND only before starting', () => {
    expect(applyStep(room('502', { status: 'in_progress' }), 'done', at)).toMatchObject({
      status: 'done',
      doneAt: at,
      housekeepingStatus: 'clean',
    })
    expect(applyStep(room('502', { status: 'in_progress' }), 'dnd', at)).toBeNull()
    expect(applyStep(room('502'), 'dnd', at)).toMatchObject({ dndAt: at })
  })
})

const STATUSES: RoomWorkStatus[] = ['pending', 'in_progress', 'done', 'inspected', 'reclean']

describe('progressChange (the phone and the server use this one rule)', () => {
  const dnd = '2026-11-25T09:40:00.000Z'
  // Every status × step, without and with Do not disturb set.
  const expected: Record<RoomWorkStatus, Record<string, string>> = {
    pending: { start: 'apply', done: 'apply', dnd: 'apply' },
    in_progress: { start: 'unchanged', done: 'apply', dnd: 'STARTED' },
    done: { start: 'ALREADY_DONE', done: 'unchanged', dnd: 'ALREADY_DONE' },
    inspected: { start: 'ALREADY_INSPECTED', done: 'ALREADY_INSPECTED', dnd: 'ALREADY_INSPECTED' },
    reclean: { start: 'apply', done: 'apply', dnd: 'STARTED' },
  }
  for (const status of STATUSES) {
    for (const step of PROGRESS_STEPS) {
      it(`${step} on ${status}`, () => {
        expect(progressChange({ status, dndAt: null }, step)).toBe(expected[status][step])
        const withDnd =
          step === 'dnd' && status === 'pending' ? 'unchanged' : expected[status][step]
        expect(progressChange({ status, dndAt: dnd }, step)).toBe(withDnd)
        // The phone offers the step exactly when the server would apply or ignore it.
        const phone = applyStep(room('404', { status }), step, dnd)
        expect(phone === null).toBe(!['apply', 'unchanged'].includes(expected[status][step] ?? ''))
      })
    }
  }

  it('restarts a room sent back, and Done from it marks it clean', () => {
    const at = '2026-11-25T11:20:00.000Z'
    expect(applyStep(room('404', { status: 'reclean' }), 'start', at)).toMatchObject({
      status: 'in_progress',
      startedAt: at,
    })
    expect(applyStep(room('404', { status: 'reclean' }), 'done', at)).toMatchObject({
      status: 'done',
      housekeepingStatus: 'clean',
    })
  })

  it('keeps the first DND time on a second DND, as the server does', () => {
    const first = room('405', { dndAt: '2026-11-25T09:40:00.000Z' })
    expect(applyStep(first, 'dnd', '2026-11-25T10:00:00.000Z')).toBe(first)
  })
})

describe('inspectionChange', () => {
  const expected: Record<RoomWorkStatus, Record<'pass' | 'fail', string>> = {
    pending: { pass: 'NOT_DONE', fail: 'NOT_DONE' },
    in_progress: { pass: 'NOT_DONE', fail: 'NOT_DONE' },
    done: { pass: 'apply', fail: 'apply' },
    inspected: { pass: 'unchanged', fail: 'ALREADY_INSPECTED' },
    reclean: { pass: 'SENT_BACK', fail: 'unchanged' },
  }
  for (const status of STATUSES) {
    for (const result of ['pass', 'fail'] as const) {
      it(`${result} on ${status}`, () => {
        expect(inspectionChange(status, result)).toBe(expected[status][result])
      })
    }
  }
})

describe('a room sent back', () => {
  it('sits right under the room being cleaned, above vacant turns and stayovers', () => {
    const list = [
      room('405', { vip: true }),
      room('403', { occupancy: 'vacant' }),
      room('502', { occupancy: 'arrival', arrivalToday: true }),
      room('404', { occupancy: 'vacant', status: 'reclean' }),
      room('401', { status: 'reclean' }),
      room('306', { status: 'in_progress' }),
    ]
    expect(orderShiftRooms(list).map((r) => r.number)).toEqual([
      '306',
      '401',
      '404',
      '502',
      '403',
      '405',
    ])
    expect(shiftGroup(list[3] as ShiftRoomFacts)).toBe('reclean')
  })
})
