// Inspections (spec: docs/specs/stage-2-inspections.md): the order of the inspector's list, and what
// a pass or fail does to one room on it. The server orders the list; the phone runs the same rules
// over results still in its outbox, so both agree.
import type { InspectInput, InspectionRoom } from './contracts/housekeeping.ts'
import { compareRoomNumbers } from './rooms.ts'
import { type InspectionResult, inspectionChange } from './shift.ts'

// Done (to inspect) first, then sent back (and restarted after it), then inspected.
export type InspectionSection = 'to_inspect' | 'sent_back' | 'inspected'

export const inspectionSection = (room: Pick<InspectionRoom, 'status'>): InspectionSection =>
  room.status === 'done' ? 'to_inspect' : room.status === 'inspected' ? 'inspected' : 'sent_back'

// Round 2 (D49, N6): the board, the supervisor's Home and Inspections count rooms from their status,
// with one rule each. Dirty is every dirty room (out of order too: it is still dirty). Due for
// inspection is a room clean and not inspected that nobody is cleaning again: no assignment this
// shift (marked clean before, or on an earlier shift; Inspections records one when it reads) or
// one an attendant marked done.
type CountedRoom = { status: string; assignment: { status: string } | null }

export const isDueForInspection = (room: CountedRoom) =>
  room.status === 'clean' && (room.assignment === null || room.assignment.status === 'done')

export function housekeepingCounts(rooms: readonly CountedRoom[]) {
  let dirty = 0
  let toInspect = 0
  for (const room of rooms) {
    if (room.status === 'dirty') dirty += 1
    if (isDueForInspection(room)) toInspect += 1
  }
  return { dirty, toInspect }
}

const RANK: Record<InspectionSection, number> = { to_inspect: 0, sent_back: 1, inspected: 2 }

// To inspect: an arrival today first, then the longest waiting. The rest: the latest first.
export function compareInspections(a: InspectionRoom, b: InspectionRoom): number {
  const sa = inspectionSection(a)
  const sb = inspectionSection(b)
  if (sa !== sb) return RANK[sa] - RANK[sb]
  if (sa === 'to_inspect') {
    if (a.arrivalToday !== b.arrivalToday) return a.arrivalToday ? -1 : 1
    if (a.doneAt && b.doneAt && a.doneAt !== b.doneAt) return a.doneAt < b.doneAt ? -1 : 1
  } else if (a.last && b.last && a.last.at !== b.last.at) {
    return a.last.at > b.last.at ? -1 : 1
  }
  return compareRoomNumbers(a.number, b.number)
}

export const orderInspections = <T extends InspectionRoom>(rooms: readonly T[]): T[] =>
  [...rooms].sort(compareInspections)

// What a pass or fail does to a room on the phone's copy of the list, as on the server: null when it
// doesn't apply to the room as it is now.
export function applyInspection<T extends InspectionRoom>(
  room: T,
  result: {
    result: InspectionResult
    at: string
    by: string
    items: string[]
    note?: string | undefined
  },
): T | null {
  const change = inspectionChange(room.status, result.result)
  if (change === 'unchanged') return room
  if (change !== 'apply') return null
  const pass = result.result === 'pass'
  return {
    ...room,
    status: pass ? 'inspected' : 'reclean',
    housekeepingStatus: pass ? 'inspected' : 'dirty',
    doneAt: pass ? room.doneAt : null,
    fails: pass ? room.fails : room.fails + 1,
    last: {
      by: result.by,
      at: result.at,
      items: pass ? [] : result.items,
      note: pass ? null : result.note || null,
    },
  }
}

// What a pass or fail sent (or waiting to be sent) says, for applyInspection.
export const inspectionOf = (
  input: Pick<InspectInput, 'result' | 'occurredAt' | 'failedItems' | 'note'>,
  by: string,
) => ({
  result: input.result,
  at: input.occurredAt,
  by,
  items: input.failedItems ?? [],
  note: input.note,
})
