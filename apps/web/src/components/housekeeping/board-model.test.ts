// The board's pure parts (spec: stage-2-room-status-board.md): chip counts, Rush, floors and their
// summaries, the tile's words, a change waiting on the device, and what a bulk mark changes.
import type { Board, BoardRoom } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  boardLine,
  bulkTargets,
  counts,
  floorsOf,
  isRush,
  matches,
  occupancyWords,
  toneOf,
  withOverlay,
} from './board-model'

let n = 0
const room = (patch: Partial<BoardRoom> = {}): BoardRoom => {
  n += 1
  return {
    id: `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`,
    number: String(400 + n),
    floor: 4,
    roomTypeCode: 'DLK',
    roomTypeName: 'Deluxe King',
    status: 'inspected',
    statusBy: null,
    statusAt: null,
    occupancy: 'vacant',
    outOfOrder: null,
    ...patch,
  }
}

describe('room status board', () => {
  const rush = room({ number: '502', floor: 5, status: 'dirty', occupancy: 'arrival' })
  const ready = room({ number: '501', floor: 5, status: 'inspected', occupancy: 'arrival' })
  const stay = room({ number: '402', status: 'dirty', occupancy: 'stayover' })
  const due = room({ number: '504', floor: 5, status: 'dirty', occupancy: 'due_out' })
  const clean = room({ number: '403', status: 'clean' })
  const ooo = room({
    number: '503',
    floor: 5,
    status: 'dirty',
    outOfOrder: { reason: 'ac', reasonText: null, backInService: '2026-11-27' },
  })
  const all = [stay, clean, ready, rush, ooo, due]

  it('counts each chip, with Rush for arrivals in dirty rooms only', () => {
    expect(isRush(rush)).toBe(true)
    expect(isRush(ready)).toBe(false)
    expect(isRush({ ...rush, outOfOrder: ooo.outOfOrder })).toBe(false)
    expect(counts(all)).toEqual({
      all: 6,
      dirty: 4,
      clean: 1,
      inspected: 1,
      arrival: 2,
      rush: 1,
      due_out: 1,
      out_of_order: 1,
    })
    expect(all.filter((r) => matches(r, 'due_out'))).toEqual([due])
  })

  it('groups by floor with a summary, and words each tile', () => {
    const floors = floorsOf(all)
    expect(floors.map((f) => [f.name, f.rooms.length, f.summary])).toEqual([
      ['Floor 4', 2, '1 ready · 1 dirty'],
      ['Floor 5', 4, '1 ready · 2 dirty · 1 out of order'],
    ])
    expect(floorsOf([room({ floor: 0 })])[0]?.name).toBe('Ground floor')
    expect(occupancyWords(ooo)).toBe('Back 27 Nov')
    expect(occupancyWords(ready)).toBe('Vacant · arrival')
    expect(occupancyWords(due)).toBe('Due out')
    expect([toneOf(ooo), toneOf(stay), toneOf(clean)]).toEqual(['ro', 'am', 'em'])
  })

  it('shows a change waiting on the device, and marks in bulk only what changes', () => {
    const shown = withOverlay(all, new Map([[stay.id, 'clean' as const]]))
    expect(shown.find((r) => r.id === stay.id)).toMatchObject({ status: 'clean', pending: true })
    const picked = new Set([rush.id, ready.id, clean.id])
    const { toClean, toDirty } = bulkTargets(shown, picked)
    expect(toClean.map((r) => r.number)).toEqual(['502'])
    expect(toDirty.map((r) => r.number).sort()).toEqual(['403', '501'])
  })

  it('says the date, the rooms and the floors, and the arrivals', () => {
    const board = {
      hotel: {
        id: rush.id,
        name: 'Kora Victoria Island',
        businessDate: '2026-11-25',
        timeZone: 'Africa/Lagos',
      },
      can: { status: true, setUpRooms: false },
      rooms: all,
    } satisfies Board
    expect(boardLine(board)).toBe('25 Nov 2026 · 6 rooms on floors 4–5 · 2 arrivals today')
  })
})
