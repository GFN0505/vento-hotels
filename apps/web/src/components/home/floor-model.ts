// The housekeeping supervisor's and maintenance's Homes as tiles and needs-attention lines (spec:
// docs/specs/stage-2-housekeeping-homes.md), kept pure so the words are unit-tested. Every figure
// comes from the read its screen already makes: the room status board, Leakage's open room
// discrepancies, the maintenance board and Assets & power. Nothing is counted twice.
import {
  type Board,
  type BoardRoom,
  dec,
  formatQuantity,
  formatRateDate,
  housekeepingCounts,
  type PowerLog,
  rangeLabel,
  type WorkOrderBoard,
  workOrderAge,
} from '@vento/shared'
import { naira, overTarget } from '../maintenance/power-model'
import type { AttentionItem } from './attention'
import { discrepancyTile, plural, type Tile, urgentTile } from './figures-model'

// An arrival today in a vacant room, as the board's Arrival today chip counts it; ready once it is
// clean or inspected and not out of order (the board's Rush is the dirty ones).
export const isArrivalRoom = (room: BoardRoom) => room.occupancy === 'arrival'
const isReady = (room: BoardRoom) => room.status !== 'dirty' && !room.outOfOrder

export function arrivalRooms(board: Board) {
  const rooms = board.rooms.filter(isArrivalRoom)
  const notReady = rooms.filter((room) => !isReady(room))
  return { rooms: rooms.length, ready: rooms.length - notReady.length, notReady }
}

// Dirty rooms still to clean: out of order ones wait for maintenance, not an attendant.
const dirtyRooms = (board: Board) =>
  board.rooms.filter((room) => room.status === 'dirty' && !room.outOfOrder)

// Open discrepancies as Leakage lists them: every one counts (two on one room are two), and the
// rooms they're on name them once.
export type OpenDiscrepancies = { count: number; rooms: string[] }

export function discrepanciesOf(items: readonly { roomNumber: string }[]): OpenDiscrepancies {
  return { count: items.length, rooms: [...new Set(items.map((item) => item.roomNumber))] }
}

export function supervisorTiles(board: Board, discrepancies: OpenDiscrepancies | null): Tile[] {
  const arrivals = arrivalRooms(board)
  // The board's own counts (round 2, N6 and D49): the Dirty chip and Clean, not inspected.
  const counted = housekeepingCounts(board.rooms)
  const toClean = dirtyRooms(board)
  const unassigned = toClean.filter((room) => !room.assignment).length
  const dirtyOutOfOrder = counted.dirty - toClean.length
  const outOfOrder = board.rooms.filter((room) => room.outOfOrder).length
  const tiles: Tile[] = [
    {
      key: 'arrivalRooms',
      label: "Rooms for today's arrivals",
      value: String(arrivals.rooms),
      context:
        arrivals.rooms === 0
          ? 'No arrivals have a room yet'
          : `${arrivals.ready} ready · ${arrivals.notReady.length} not ready`,
      tone: arrivals.notReady.length > 0 ? 'amber' : 'violet',
      to: '/housekeeping',
      search: { show: 'arrival' },
      progress:
        arrivals.rooms > 0
          ? { done: arrivals.ready, of: arrivals.rooms, label: 'Ready' }
          : undefined,
    },
    {
      key: 'dirty',
      label: 'Dirty rooms',
      value: String(counted.dirty),
      context: [
        unassigned > 0 ? `${unassigned} not assigned` : 'All assigned',
        dirtyOutOfOrder > 0 ? `${dirtyOutOfOrder} out of order` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      tone: unassigned > 0 ? 'amber' : 'blue',
      to: '/housekeeping',
      search: { show: 'dirty' },
    },
  ]
  if (board.can.inspect) {
    const due = counted.toInspect
    tiles.push({
      key: 'inspections',
      label: 'Inspections due',
      value: String(due),
      context: due === 0 ? 'None waiting' : 'Clean, not inspected',
      tone: due === 0 ? 'emerald' : 'blue',
      to: '/inspections',
    })
  }
  tiles.push({
    key: 'outOfOrder',
    label: 'Out of order',
    value: String(outOfOrder),
    context: outOfOrder === 0 ? 'Every room in service' : `Tonight · ${plural(outOfOrder, 'room')}`,
    tone: 'slate',
    to: '/housekeeping',
    search: { show: 'out_of_order' },
  })
  if (discrepancies) tiles.push(discrepancyTile(discrepancies.count, discrepancies.rooms))
  return tiles
}

// "40 dirty (1 out of order) · 31 clean (3 out of order)": the Dirty rooms tile's own count (round 3
// N6), saying which of them wait for maintenance.
export function floorLegend(rooms: readonly BoardRoom[]): string {
  const part = (dirty: boolean) => {
    const found = rooms.filter((room) => (room.status === 'dirty') === dirty)
    const out = found.filter((room) => room.outOfOrder).length
    return `${found.length} ${dirty ? 'dirty' : 'clean'}${out > 0 ? ` (${out} out of order)` : ''}`
  }
  return `${part(true)} · ${part(false)}`
}

export type FloorAttention = {
  key: string
  tone: 'amber' | 'blue'
  title: string
  detail: string
  action: NonNullable<AttentionItem['action']>
}

const roomList = (numbers: readonly string[]) =>
  `${numbers.length === 1 ? 'Room' : 'Rooms'} ${numbers.slice(0, 6).join(', ')}${numbers.length > 6 ? ` and ${numbers.length - 6} more` : ''}`

// The GM's summary carries the count; the supervisor's read names the rooms.
export function discrepancyAttention(count: number, rooms?: readonly string[]): FloorAttention[] {
  if (count === 0) return []
  return [
    {
      key: 'discrepancies',
      tone: 'amber',
      title: `${plural(count, 'room discrepancy', 'room discrepancies')} open`,
      detail: `${rooms?.length ? `${roomList(rooms)}. ` : ''}Night audit waits until each is resolved.`,
      action: { label: 'Resolve', to: '/leakage' },
    },
  ]
}

export function urgentAttention(count: number): FloorAttention[] {
  if (count === 0) return []
  return [
    {
      key: 'urgent',
      tone: 'amber',
      title: plural(count, 'urgent work order'),
      detail: 'Not resolved yet, on the maintenance board.',
      action: { label: 'Open', to: '/maintenance' },
    },
  ]
}

export function supervisorAttention(
  board: Board,
  discrepancies: OpenDiscrepancies | null,
): FloorAttention[] {
  const items: FloorAttention[] = []
  const { notReady } = arrivalRooms(board)
  if (notReady.length > 0) {
    items.push({
      key: 'not-ready',
      tone: 'amber',
      title: `${plural(notReady.length, 'arrival room')} not ready`,
      detail: `${roomList(notReady.map((room) => room.number))}. A guest arrives today in each.`,
      action: { label: 'Show', to: '/housekeeping', search: { show: 'arrival' } },
    })
  }
  const unassigned = dirtyRooms(board).filter((room) => !room.assignment).length
  if (unassigned > 0) {
    items.push({
      key: 'unassigned',
      tone: 'blue',
      title: `${plural(unassigned, 'dirty room')} not assigned`,
      detail: 'Nobody cleans them this shift yet.',
      action: { label: 'Assign', to: '/housekeeping', search: { show: 'dirty' } },
    })
  }
  return [
    ...items,
    ...(discrepancies ? discrepancyAttention(discrepancies.count, discrepancies.rooms) : []),
  ]
}

// --- Maintenance --------------------------------------------------------------------------------

export const urgentOpen = (board: WorkOrderBoard) =>
  board.items
    .filter((item) => item.priority === 'urgent' && item.status !== 'resolved')
    .sort((a, b) => (a.reportedAt < b.reportedAt ? -1 : a.reportedAt > b.reportedAt ? 1 : 0))

export function maintenanceTiles(board: WorkOrderBoard, power: PowerLog | null, now: Date): Tile[] {
  const urgent = urgentOpen(board)
  const oldest = urgent[0]
  const done = board.items.filter((item) => item.status === 'resolved').length
  const tiles: Tile[] = [
    urgentTile(urgent.length, oldest ? workOrderAge(oldest.reportedAt, now) : null),
    {
      key: 'workOrders',
      label: 'Open work orders',
      value: String(board.counts.open),
      context: board.counts.open === 0 ? 'Nothing open' : 'Not resolved yet',
      tone: 'blue',
      to: '/maintenance',
    },
    {
      key: 'outOfOrder',
      label: 'Rooms out of order',
      value: String(board.counts.outOfOrder),
      context: 'Tonight, from work orders',
      tone: 'slate',
      to: '/maintenance',
    },
    {
      key: 'done',
      label: 'Done today',
      value: String(done),
      context: `Resolved on ${formatRateDate(board.hotel.businessDate, false)}`,
      tone: 'emerald',
      to: '/maintenance',
    },
  ]
  if (power) tiles.push(dieselTile(power))
  return tiles
}

// The tank from the latest dip, the last logged day's diesel against the days logged before it in
// the same 7, and this month's cost per occupied room against the GM's target (amber above it).
export function dieselTile(log: PowerLog): Tile {
  const base = { key: 'diesel', label: 'Diesel', to: '/maintenance/power' } as const
  const saved = log.days.filter((day) => day.saved && day.dieselUsed !== null)
  const last = saved.at(-1)
  if (!last)
    return { ...base, value: 'No readings yet', context: 'Log the first day', tone: 'slate' }
  const { tank, mtd } = log.tiles
  const earlier = saved.slice(0, -1)
  const average = earlier.length
    ? earlier
        .reduce((sum, day) => sum.add(day.dieselUsed ?? '0'), dec('0'))
        .div(earlier.length)
        .toFixed(0)
    : null
  const before = average ? ` (${formatQuantity(average)} L a day before)` : ''
  const used = `${formatQuantity(last.dieselUsed ?? '0')} L used ${formatRateDate(last.businessDate, false)}${before}`
  const over = overTarget(mtd.perRoom, log.target)
  return {
    ...base,
    value: tank.percent === null ? 'No dip yet' : `${tank.percent}%`,
    context: tank.daysLeft === null ? used : `About ${plural(tank.daysLeft, 'day')} left · ${used}`,
    tone: over ? 'amber' : 'emerald',
    note: mtd.perRoom
      ? {
          text: `${naira(mtd.perRoom)} per occupied room this month${log.target ? ` · target ${naira(log.target)}` : ''}`,
          over,
        }
      : undefined,
  }
}

const IN_USE = { arrival: 'arrival today', stayover: 'guest in', due_out: 'guest due out' } as const

// Urgent work orders on a room a guest is in or arriving to today.
export function maintenanceAttention(board: WorkOrderBoard): FloorAttention[] {
  const hit = urgentOpen(board).flatMap((item) =>
    item.room && item.room.occupancy !== 'vacant'
      ? [`Room ${item.room.number} (${IN_USE[item.room.occupancy]})`]
      : [],
  )
  if (hit.length === 0) return []
  return [
    {
      key: 'urgent-in-use',
      tone: 'amber',
      title: `${plural(hit.length, 'urgent work order')} on rooms in use`,
      detail: `${hit.slice(0, 4).join(' · ')}${hit.length > 4 ? ` and ${hit.length - 4} more` : ''}.`,
      action: { label: 'Open', to: '/maintenance' },
    },
  ]
}

// Stage 4 brick 5: a channel sold rooms the hotel didn't have. One line naming the bookings, opening
// the first (each one clears as it is moved or walked).
export function overbookedAttention(
  overbooked: readonly { reservationId: string; number: string }[],
  hotelId: string,
): FloorAttention[] {
  const [first] = overbooked
  if (!first) return []
  const one = overbooked.length === 1
  const numbers = overbooked.map((o) => o.number)
  return [
    {
      key: 'overbooked',
      tone: 'amber',
      title: one
        ? 'A channel sold a room you no longer have'
        : `Channels sold ${overbooked.length} rooms you no longer have`,
      detail: `${numbers.slice(0, 4).join(', ')}${numbers.length > 4 ? ` and ${numbers.length - 4} more` : ''} · move the guest to another room type, or walk them.`,
      action: {
        label: one ? 'Open reservation' : `Open ${first.number}`,
        to: '/reservations',
        search: { q: first.number, hotel: hotelId },
      },
    },
  ]
}

// Stage 4 brick 9: a site, OTA or chat booking taken for a blacklisted guest (never refused, since
// the guest was already told yes). One line each, the first three, opening the reservation.
export function blacklistedAttention(
  bookings: readonly {
    reservationId: string
    number: string
    guestName: string
    arrival: string
    departure: string
    reason: string
  }[],
  hotelId: string,
): FloorAttention[] {
  return bookings.slice(0, 3).map((b) => ({
    key: `blacklisted-${b.reservationId}`,
    tone: 'amber',
    title: 'Blacklisted guest booked',
    detail: `${b.guestName} · ${rangeLabel(b.arrival, b.departure)} · ${b.reason}`,
    action: {
      label: 'Open reservation',
      to: '/reservations',
      search: { q: b.number, hotel: hotelId },
    },
  }))
}
