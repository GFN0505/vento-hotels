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
  arrival: 'Arrival today',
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
