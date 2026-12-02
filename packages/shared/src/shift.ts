// The attendant's rooms (spec: docs/specs/stage-2-attendant-rooms.md): the order an attendant works
// her rooms in (plan ⚑ 6), and what a Start, Done or DND does to one room on her list. The server
// orders the list; the phone runs the same rules after a change made offline, so both agree.
import { compareRoomNumbers } from './rooms.ts'

export const CHECKLIST_KINDS = ['departure', 'stayover'] as const
export type ChecklistKind = (typeof CHECKLIST_KINDS)[number]

export const CHECKLIST_MAX_ITEMS = 20
export const CHECKLIST_ITEM_MAX = 80

// The standard lists, used for a room type that has none of its own (Settings › Housekeeping).
export const STANDARD_CHECKLISTS: Record<ChecklistKind, readonly string[]> = {
  departure: [
    'Strip and remake bed',
    'Bathroom: clean and restock',
    'Restock amenities',
    'Dust, vacuum, mop',
    'Check AC, TV and lights',
    'Count minibar',
    'Curtains and windows',
    'Final look',
  ],
  stayover: [
    'Make bed',
    'Bathroom: clean, fresh towels',
    'Empty bins',
    'Restock amenities',
    'Tidy and dust',
    'Final look',
  ],
}

export const PROGRESS_STEPS = ['start', 'done', 'dnd'] as const
export type ProgressStep = (typeof PROGRESS_STEPS)[number]

// Where a room sits in the list, top to bottom.
export const SHIFT_GROUPS = [
  'cleaning',
  'turn',
  'guest_in',
  'stayover',
  'ready',
  'dnd',
  'done',
] as const
export type ShiftGroup = (typeof SHIFT_GROUPS)[number]

// What the ordering needs to know about one room on the list.
export type ShiftRoomFacts = {
  number: string
  status: 'pending' | 'in_progress' | 'done' | 'inspected' | 'reclean'
  housekeepingStatus: 'clean' | 'inspected' | 'dirty'
  occupancy: 'vacant' | 'arrival' | 'stayover' | 'due_out'
  arrivalToday: boolean
  vip: boolean
  dndAt: string | null
}

export function shiftGroup(room: ShiftRoomFacts): ShiftGroup {
  if (room.status === 'in_progress') return 'cleaning'
  if (room.status === 'done' || room.status === 'inspected') return 'done'
  if (room.dndAt) return 'dnd'
  if (room.occupancy === 'due_out') return 'guest_in'
  if (room.occupancy === 'stayover') return 'stayover'
  // Vacant (an arrival today may be waiting for it): to turn while dirty, else already clean.
  return room.housekeepingStatus === 'dirty' || room.status === 'reclean' ? 'turn' : 'ready'
}

const rank = (group: ShiftGroup) => SHIFT_GROUPS.indexOf(group)

// Within a group, an arrival today (or a VIP stayover) goes first, a DND by its time, then room number.
export function compareShiftRooms(a: ShiftRoomFacts, b: ShiftRoomFacts): number {
  const ga = shiftGroup(a)
  const gb = shiftGroup(b)
  if (ga !== gb) return rank(ga) - rank(gb)
  if (ga === 'stayover' && a.vip !== b.vip) return a.vip ? -1 : 1
  if ((ga === 'turn' || ga === 'guest_in') && a.arrivalToday !== b.arrivalToday) {
    return a.arrivalToday ? -1 : 1
  }
  if (ga === 'dnd' && a.dndAt && b.dndAt && a.dndAt !== b.dndAt) {
    return a.dndAt < b.dndAt ? -1 : 1
  }
  return compareRoomNumbers(a.number, b.number)
}

export function orderShiftRooms<T extends ShiftRoomFacts>(rooms: readonly T[]): T[] {
  return [...rooms].sort(compareShiftRooms)
}

// A dirty room with an arrival today: the board's Rush.
export const isShiftRush = (room: ShiftRoomFacts) =>
  room.arrivalToday && room.housekeepingStatus === 'dirty' && shiftGroup(room) !== 'done'

// Departure list for a vacant or due-out room, stayover list for a stayover.
export const checklistKindOf = (occupancy: ShiftRoomFacts['occupancy']): ChecklistKind =>
  occupancy === 'stayover' ? 'stayover' : 'departure'

type Progressable = ShiftRoomFacts & {
  startedAt: string | null
  doneAt: string | null
}

// What a step does to a room on the phone's copy of the list, the same as on the server: null when
// the step doesn't apply to the room as it is now (the button isn't offered).
export function applyStep<T extends Progressable>(
  room: T,
  step: ProgressStep,
  at: string,
): T | null {
  if (step === 'start') {
    if (room.status === 'in_progress') return room
    if (room.status !== 'pending' && room.status !== 'reclean') return null
    return { ...room, status: 'in_progress', startedAt: at, dndAt: null }
  }
  if (step === 'done') {
    if (room.status === 'done') return room
    if (room.status !== 'pending' && room.status !== 'in_progress') return null
    return { ...room, status: 'done', doneAt: at, housekeepingStatus: 'clean', dndAt: null }
  }
  if (room.status !== 'pending') return null
  return { ...room, dndAt: at }
}
