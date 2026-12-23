// What the room status board shows (spec: stage-2-room-status-board.md), kept pure so it's tested
// without a browser: the filter chips and their counts, floors, a tile's tone and words, and which
// selected rooms a bulk mark changes.
import { type Board, type BoardRoom, formatRateDate, type RoomStatus } from '@vento/shared'
import { BOARD_FILTERS, type BoardFilter } from './board-filters'

export { BOARD_FILTERS, type BoardFilter, FILTER_LABELS, isFilter } from './board-filters'

// "No rooms are dirty at Kora Victoria Island right now."
export const FILTER_EMPTY: Record<BoardFilter, string> = {
  all: 'No rooms',
  dirty: 'No rooms are dirty',
  clean: 'No rooms are waiting for inspection',
  inspected: 'No rooms are inspected',
  arrival: 'No arrivals have a room',
  rush: 'No arrivals are waiting for a dirty room',
  due_out: 'No guests are due out',
  out_of_order: 'No rooms are out of order',
  unassigned: 'Every room has an attendant',
}

// A room as shown: its status with any change waiting on this device.
export type ShownRoom = BoardRoom & { pending: boolean }

export function withOverlay(
  rooms: readonly BoardRoom[],
  overlay: ReadonlyMap<string, RoomStatus>,
): ShownRoom[] {
  return rooms.map((room) => {
    const waiting = overlay.get(room.id)
    return waiting ? { ...room, status: waiting, pending: true } : { ...room, pending: false }
  })
}

// An arrival today whose room is still dirty: the one to clean first.
export const isRush = (room: BoardRoom) =>
  room.occupancy === 'arrival' && room.status === 'dirty' && !room.outOfOrder

export function matches(room: BoardRoom, filter: BoardFilter): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'dirty':
    case 'clean':
    case 'inspected':
      return room.status === filter
    case 'arrival':
      return room.occupancy === 'arrival'
    case 'rush':
      return isRush(room)
    case 'due_out':
      return room.occupancy === 'due_out'
    case 'out_of_order':
      return room.outOfOrder !== null
    // Out of order rooms aren't cleaned, so they're never waiting for an attendant.
    case 'unassigned':
      return room.assignment === null && !room.outOfOrder
  }
}

// "Grace A."
export const shortName = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/)
  const last = rest.at(-1)
  return last ? `${first} ${last.slice(0, 1)}.` : (first ?? name)
}

// The tile's attendant line (brick 3): "In progress · Blessing U.", "DND · Blessing U.", "Done ·
// Blessing U.", or just the name before she starts. Brick 4: "Inspected · …", "Sent back · …".
export function tileAttendant(assignment: NonNullable<BoardRoom['assignment']>): string {
  const name = shortName(assignment.attendantName)
  if (assignment.status === 'in_progress') return `In progress · ${name}`
  if (assignment.status === 'done') return `Done · ${name}`
  if (assignment.status === 'inspected') return `Inspected · ${name}`
  if (assignment.status === 'reclean') return `Sent back · ${name}`
  if (assignment.status === 'pending' && assignment.dndAt) return `DND · ${name}`
  return name
}

// Credits as tenths, so totals never pick up float noise ("9.5").
const toTenths = (value: string) => Math.round(Number(value) * 10)
export const creditsOf = (rooms: readonly BoardRoom[]) => {
  const tenths = rooms.reduce((sum, room) => sum + toTenths(room.credits), 0)
  return `${Math.floor(tenths / 10)}.${tenths % 10}`
}

export const roomsWord = (count: number) => (count === 1 ? '1 room' : `${count} rooms`)

// "Floors 4–5", "Floor 6", or nothing.
export function floorsWords(floors: readonly number[]): string {
  if (!floors.length) return ''
  const first = floors[0] ?? 0
  const last = floors.at(-1) ?? first
  if (floors.length === 1) return floorName(first)
  const consecutive = last - first === floors.length - 1
  return consecutive ? `Floors ${first}–${last}` : `Floors ${floors.join(', ')}`
}

// One attendant's line in the panel: "8 rooms · 9.5 credits · Floors 4–5 · 0 of 8 done".
export function attendantLine(attendant: Board['attendants'][number]): string {
  if (!attendant.rooms) return 'No rooms yet'
  return [
    roomsWord(attendant.rooms),
    `${attendant.credits} credits`,
    floorsWords(attendant.floors),
    `${attendant.done} of ${attendant.rooms} done`,
    // Inspections that sent a room back this shift (walkthrough: "Inspection fails twice").
    attendant.fails ? `${attendant.fails} sent back` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

// Which selected rooms an Assign changes: those not already that attendant's. Rooms someone has
// started stay theirs (the server refuses them), so they're left out up front.
export function assignTargets(
  rooms: readonly ShownRoom[],
  selected: ReadonlySet<string>,
  attendantId: string | null,
) {
  const picked = rooms.filter((r) => selected.has(r.id))
  const started = picked.filter(
    (r) =>
      r.assignment && r.assignment.status !== 'pending' && r.assignment.attendantId !== attendantId,
  )
  const change = picked.filter(
    (r) => (r.assignment?.attendantId ?? null) !== attendantId && !started.includes(r),
  )
  return { change, started }
}

export function counts(rooms: readonly BoardRoom[]): Record<BoardFilter, number> {
  const out = Object.fromEntries(BOARD_FILTERS.map((f) => [f, 0])) as Record<BoardFilter, number>
  for (const room of rooms) for (const f of BOARD_FILTERS) if (matches(room, f)) out[f] += 1
  return out
}

export const floorName = (floor: number) =>
  floor === 0 ? 'Ground floor' : floor < 0 ? `Basement ${-floor}` : `Floor ${floor}`

export type Floor<R extends BoardRoom> = {
  floor: number
  name: string
  rooms: R[]
  summary: string
}

// Rooms arrive sorted by floor, then number.
export function floorsOf<R extends BoardRoom>(rooms: readonly R[]): Floor<R>[] {
  const floors: Floor<R>[] = []
  for (const room of rooms) {
    const last = floors.at(-1)
    if (last && last.floor === room.floor) last.rooms.push(room)
    else floors.push({ floor: room.floor, name: floorName(room.floor), rooms: [room], summary: '' })
  }
  for (const f of floors) {
    const ready = f.rooms.filter((r) => r.status !== 'dirty' && !r.outOfOrder).length
    const dirty = f.rooms.filter((r) => r.status === 'dirty' && !r.outOfOrder).length
    const ooo = f.rooms.filter((r) => r.outOfOrder).length
    f.summary = [`${ready} ready`, `${dirty} dirty`, ooo ? `${ooo} out of order` : '']
      .filter(Boolean)
      .join(' · ')
  }
  return floors
}

export type Tone = 'em' | 'am' | 'ro'
export const toneOf = (room: BoardRoom): Tone =>
  room.outOfOrder ? 'ro' : room.status === 'dirty' ? 'am' : 'em'

export const STATUS_WORDS: Record<RoomStatus, string> = {
  clean: 'Clean',
  inspected: 'Inspected',
  dirty: 'Dirty',
}

// The front office line on a tile.
export function occupancyWords(room: BoardRoom): string {
  if (room.outOfOrder) return `Back ${formatRateDate(room.outOfOrder.backInService, false)}`
  switch (room.occupancy) {
    case 'arrival':
      return 'Vacant · arrival'
    case 'stayover':
      return 'Stayover'
    case 'due_out':
      return 'Due out'
    default:
      return 'Vacant'
  }
}

// "25 Nov 2026 · 124 rooms on floors 3–12 · 8 empty rooms with an arrival due": rooms, not
// guests (fix brief D7), so it differs from the front desk's "to come" by the arrivals without a
// room and those going into a room whose guest leaves today.
export function boardLine(board: Board): string {
  const floors = [...new Set(board.rooms.map((r) => r.floor))]
  const span =
    floors.length === 0
      ? ''
      : floors.length === 1
        ? ` on ${floorName(floors[0] ?? 0).toLowerCase()}`
        : ` on floors ${floors[0]}–${floors.at(-1)}`
  const arrivals = board.rooms.filter((r) => r.occupancy === 'arrival').length
  const rooms = board.rooms.length === 1 ? '1 room' : `${board.rooms.length} rooms`
  const arriving =
    arrivals === 1
      ? '1 empty room with an arrival due'
      : `${arrivals} empty rooms with an arrival due`
  return `${formatRateDate(board.hotel.businessDate)} · ${rooms}${span} · ${arriving}`
}

// A bulk mark changes only rooms it would change: Mark clean the dirty ones, Mark dirty the rest
// (an inspected room is never brought down to clean).
export function bulkTargets(rooms: readonly ShownRoom[], selected: ReadonlySet<string>) {
  const picked = rooms.filter((r) => selected.has(r.id))
  return {
    toClean: picked.filter((r) => r.status === 'dirty'),
    toDirty: picked.filter((r) => r.status !== 'dirty'),
  }
}
