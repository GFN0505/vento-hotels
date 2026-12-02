// The attendant's list order and what a step does on the phone (plan ⚑ 6).
import { describe, expect, it } from 'vitest'
import {
  applyStep,
  isShiftRush,
  orderShiftRooms,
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
