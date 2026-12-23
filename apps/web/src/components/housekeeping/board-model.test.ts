// The board's pure parts (spec: stage-2-room-status-board.md): chip counts, Rush, floors and their
// summaries, the tile's words, a change waiting on the device, and what a bulk mark changes. Brick 2
// (stage-2-assign-rooms.md): Unassigned, credits, the panel's line and what an Assign changes.
import type { Board, BoardRoom } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  assignTargets,
  attendantLine,
  boardLine,
  bulkTargets,
  counts,
  creditsOf,
  floorsOf,
  floorsWords,
  isRush,
  matches,
  occupancyWords,
  tileAttendant,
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
    credits: '1.0',
    fault: null,
    assignment: null,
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
      unassigned: 5,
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
      can: { status: true, setUpRooms: false, assign: false, inspect: false },
      rooms: all,
      attendants: [],
      lateChecks: [],
    } satisfies Board
    expect(boardLine(board)).toBe(
      '25 Nov 2026 · 6 rooms on floors 4–5 · 2 empty rooms with an arrival due',
    )
  })

  it('counts unassigned rooms, never out of order ones, and adds credits in tenths', () => {
    const blessing = {
      id: 'b',
      attendantId: '00000000-0000-7000-8000-00000000000b',
      attendantName: 'Blessing Udo',
      status: 'pending' as const,
      credits: '1.5',
      startedAt: null,
      doneAt: null,
      dndAt: null,
      fails: 0,
    }
    const mine = room({ assignment: blessing, credits: '1.5' })
    const free = room({ credits: '0.5' })
    const ooo = room({
      outOfOrder: { reason: 'ac', reasonText: null, backInService: '2026-11-27' },
    })
    expect(matches(mine, 'unassigned')).toBe(false)
    expect(matches(free, 'unassigned')).toBe(true)
    expect(matches(ooo, 'unassigned')).toBe(false)
    expect(creditsOf([mine, free, room({ credits: '0.1' })])).toBe('2.1')
  })

  it("leaves out rooms already the attendant's and rooms someone has started", () => {
    const peter = '00000000-0000-7000-8000-0000000000aa'
    const started = room({
      assignment: {
        id: 's',
        attendantId: '00000000-0000-7000-8000-0000000000bb',
        attendantName: 'Blessing Udo',
        status: 'in_progress',
        credits: '1.0',
        startedAt: null,
        doneAt: null,
        dndAt: null,
        fails: 0,
      },
    })
    const his = room({
      assignment: {
        id: 'h',
        attendantId: peter,
        attendantName: 'Peter Eko',
        status: 'pending',
        credits: '1.0',
        startedAt: null,
        doneAt: null,
        dndAt: null,
        fails: 0,
      },
    })
    const free = room()
    const shown = withOverlay([started, his, free], new Map())
    const selected = new Set([started.id, his.id, free.id])
    const forPeter = assignTargets(shown, selected, peter)
    expect(forPeter.change.map((r) => r.id)).toEqual([free.id])
    expect(forPeter.started.map((r) => r.id)).toEqual([started.id])
    expect(assignTargets(shown, selected, null).change.map((r) => r.id)).toEqual([his.id])
  })

  it("says each attendant's load in one line", () => {
    expect(floorsWords([4, 5])).toBe('Floors 4–5')
    expect(floorsWords([3, 6])).toBe('Floors 3, 6')
    expect(floorsWords([6])).toBe('Floor 6')
    const line = attendantLine({
      id: 'x',
      name: 'Blessing Udo',
      works: true,
      rooms: 8,
      done: 0,
      credits: '9.5',
      floors: [4, 5],
      fails: 0,
    })
    expect(line).toBe('8 rooms · 9.5 credits · Floors 4–5 · 0 of 8 done')
    // Brick 4: rooms an inspection sent back this shift.
    expect(
      attendantLine({
        id: 'x',
        name: 'Blessing Udo',
        works: true,
        rooms: 8,
        done: 3,
        credits: '9.5',
        floors: [4, 5],
        fails: 2,
      }),
    ).toBe('8 rooms · 9.5 credits · Floors 4–5 · 3 of 8 done · 2 sent back')
    expect(
      attendantLine({
        id: 'y',
        name: 'Peter Eko',
        works: true,
        rooms: 0,
        done: 0,
        credits: '0.0',
        floors: [],
        fails: 0,
      }),
    ).toBe('No rooms yet')
  })

  it("names the inspection's result on the tile (brick 4)", () => {
    const of = (status: NonNullable<BoardRoom['assignment']>['status']) =>
      tileAttendant({
        id: 'a',
        attendantId: 'b',
        attendantName: 'Blessing Udo',
        status,
        credits: '1.0',
        startedAt: null,
        doneAt: null,
        dndAt: null,
        fails: 1,
      })
    expect(of('inspected')).toBe('Inspected · Blessing U.')
    expect(of('reclean')).toBe('Sent back · Blessing U.')
  })
})
