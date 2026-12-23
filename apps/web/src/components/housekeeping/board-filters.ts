// The board's filter chips (specs: stage-2-room-status-board.md, stage-2-assign-rooms.md). No imports, so the route can read
// ?show= without pulling the shared package into the first page.
export const BOARD_FILTERS = [
  'all',
  'dirty',
  'clean',
  'inspected',
  'arrival',
  'rush',
  'due_out',
  'out_of_order',
  'unassigned',
] as const
export type BoardFilter = (typeof BOARD_FILTERS)[number]

export const FILTER_LABELS: Record<BoardFilter, string> = {
  all: 'All',
  dirty: 'Dirty',
  clean: 'Clean, not inspected',
  inspected: 'Inspected',
  // Rooms, not guests (fix brief D7): an empty room an arrival still to come is booked into. The
  // front desk's "to come" counts guests, with or without a room.
  arrival: 'Arrival due',
  rush: 'Rush',
  due_out: 'Due out',
  out_of_order: 'Out of order',
  unassigned: 'Unassigned',
}

// ?attendant= narrows the board to one attendant's rooms (an id; checked against the board).
export const isAttendantParam = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value)

export const isFilter = (value: unknown): value is BoardFilter =>
  typeof value === 'string' && (BOARD_FILTERS as readonly string[]).includes(value)
