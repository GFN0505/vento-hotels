import type { Board, BoardRoom, PowerLog, WorkOrderBoard, WorkOrderCard } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  arrivalRooms,
  blacklistedAttention,
  dieselTile,
  discrepanciesOf,
  floorLegend,
  maintenanceAttention,
  maintenanceTiles,
  overbookedAttention,
  supervisorAttention,
  supervisorTiles,
} from './floor-model'

const HOTEL = {
  id: 'h',
  name: 'Kora Victoria Island',
  businessDate: '2026-11-25',
  timeZone: 'Africa/Lagos',
}

function room(number: string, patch: Partial<BoardRoom> = {}): BoardRoom {
  return {
    id: number,
    number,
    floor: Number(number[0]),
    roomTypeCode: 'DLK',
    roomTypeName: 'Deluxe King',
    status: 'clean',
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
const OOO = { reason: 'ac' as const, reasonText: null, backInService: '2026-11-27' }
const assigned = (status: 'pending' | 'done') => ({
  id: 'a',
  attendantId: 'b',
  attendantName: 'Blessing Udo',
  status,
  credits: '1.0',
  startedAt: null,
  doneAt: null,
  dndAt: null,
  fails: 0,
})

const board = (rooms: BoardRoom[], inspect = true): Board => ({
  hotel: HOTEL,
  can: { status: true, setUpRooms: false, assign: true, inspect },
  rooms,
  attendants: [],
  lateChecks: [],
})

describe("the housekeeping supervisor's Home (stage-2-housekeeping-homes.md)", () => {
  const rooms = [
    room('402', { occupancy: 'arrival' }),
    room('502', { occupancy: 'arrival', status: 'dirty', assignment: assigned('pending') }),
    room('503', { occupancy: 'arrival', status: 'dirty', outOfOrder: OOO }),
    room('404', { status: 'dirty' }),
    room('405', { status: 'clean', assignment: assigned('done') }),
    // Being cleaned again: clean, but not due for inspection until it's done.
    room('406', { status: 'clean', assignment: assigned('pending') }),
  ]

  it('counts arrival rooms ready and not as the board does', () => {
    const { rooms: n, ready, notReady } = arrivalRooms(board(rooms))
    expect([n, ready, notReady.map((r) => r.number)]).toEqual([3, 1, ['502', '503']])
  })

  it('words the tiles, each opening the board on its chip', () => {
    // Two discrepancies on one room count as two, as Leakage lists them; the room is named once.
    const open = discrepanciesOf([{ roomNumber: '406' }, { roomNumber: '406' }])
    const tiles = supervisorTiles(board(rooms), open)
    expect(tiles.map((t) => [t.label, t.value, t.context, t.to, t.search])).toEqual([
      [
        "Rooms for today's arrivals",
        '3',
        '1 ready · 2 not ready',
        '/housekeeping',
        { show: 'arrival' },
      ],
      // Every dirty room, as the board's Dirty chip counts them (round 2, N6).
      ['Dirty rooms', '3', '1 not assigned · 1 out of order', '/housekeeping', { show: 'dirty' }],
      // 405 done, and 402 clean with no assignment this shift (round 2, D49); not 406.
      ['Inspections due', '2', 'Clean, not inspected', '/inspections', undefined],
      ['Out of order', '1', 'Tonight · 1 room', '/housekeeping', { show: 'out_of_order' }],
      ['Discrepancies open', '2', 'Room 406', '/leakage', undefined],
    ])
    // No inspection tile without the permission, no discrepancy tile without Leakage.
    expect(supervisorTiles(board(rooms, false), null).map((t) => t.key)).toEqual([
      'arrivalRooms',
      'dirty',
      'outOfOrder',
    ])
  })

  it("gives Rooms by floor the Dirty rooms tile's count, saying which are out of order", () => {
    const dirty = supervisorTiles(board(rooms), null).find((t) => t.key === 'dirty')
    expect(dirty?.value).toBe('3')
    expect(floorLegend(rooms)).toMatch(/^3 dirty \(1 out of order\) · \d+ clean$/)
    expect(floorLegend([room('401')])).toBe('0 dirty · 1 clean')
  })

  it('lists what needs the supervisor now', () => {
    const open = discrepanciesOf([{ roomNumber: '406' }, { roomNumber: '406' }])
    expect(supervisorAttention(board(rooms), open).map((a) => [a.title, a.detail])).toEqual([
      ['2 arrival rooms not ready', 'Rooms 502, 503. A guest arrives today in each.'],
      ['1 dirty room not assigned', 'Nobody cleans them this shift yet.'],
      ['2 room discrepancies open', 'Room 406. Night audit waits until each is resolved.'],
    ])
  })
})

function order(patch: Partial<WorkOrderCard>): WorkOrderCard {
  return {
    id: patch.number ?? 'w',
    number: 'WO-0001',
    status: 'open',
    priority: 'normal',
    area: 'room',
    category: 'ac',
    title: 'Not cooling',
    room: null,
    location: null,
    reportedByName: 'Blessing Udo',
    reportedAt: '2026-11-25T08:00:00.000Z',
    assignee: null,
    outOfOrderTo: null,
    resolvedAt: null,
    resolvedBusinessDate: null,
    resolutionNote: null,
    hasPhoto: false,
    ...patch,
  }
}

describe("maintenance's Home", () => {
  const workOrders: WorkOrderBoard = {
    hotel: HOTEL,
    can: { manage: true, outOfOrder: true },
    counts: { open: 3, urgent: 2, outOfOrder: 1 },
    items: [
      order({
        number: 'WO-0003',
        priority: 'urgent',
        reportedAt: '2026-11-25T09:00:00.000Z',
        room: { id: 'r', number: '702', occupancy: 'stayover' },
      }),
      order({
        number: 'WO-0002',
        priority: 'urgent',
        reportedAt: '2026-11-25T07:00:00.000Z',
        area: 'kitchen',
        location: 'Kitchen',
      }),
      order({ number: 'WO-0004' }),
      order({ number: 'WO-0001', status: 'resolved', resolvedBusinessDate: '2026-11-25' }),
    ],
  }

  it("leads with urgent work orders and the oldest one's age", () => {
    const tiles = maintenanceTiles(workOrders, null, new Date('2026-11-25T10:10:00.000Z'))
    expect(tiles.map((t) => [t.label, t.value, t.context])).toEqual([
      ['Urgent work orders', '2', 'Oldest open 3 h 10 min'],
      ['Open work orders', '3', 'Not resolved yet'],
      ['Rooms out of order', '1', 'Tonight, from work orders'],
      ['Done today', '1', 'Resolved on 25 Nov'],
    ])
  })

  it('flags urgent work orders on rooms in use', () => {
    expect(maintenanceAttention(workOrders).map((a) => [a.title, a.detail])).toEqual([
      ['1 urgent work order on rooms in use', 'Room 702 (guest in).'],
    ])
  })

  it('shows the tank, the last day against the days before, and cost against the target', () => {
    const day = (businessDate: string, dieselUsed: string | null) => ({
      businessDate,
      saved: dieselUsed !== null,
      dieselUsed,
    })
    const log = {
      target: '11000.00',
      days: [day('2026-11-23', '700'), day('2026-11-24', '900'), day('2026-11-25', '860')],
      tiles: {
        mtd: { perRoom: '11974.23', days: 3 },
        tank: { dip: '4000', dipDate: '2026-11-25', capacity: 10000, percent: 40, daysLeft: 4 },
      },
    } as unknown as PowerLog
    expect(dieselTile(log)).toMatchObject({
      value: '40%',
      context: 'About 4 days left · 860 L used 25 Nov (800 L a day before)',
      tone: 'amber',
      to: '/maintenance/power',
      note: { text: '₦11,974.23 per occupied room this month · target ₦11,000.00', over: true },
    })
    // Every generator archived: no tank to measure against, so no level.
    const noTank = {
      ...log,
      target: null,
      tiles: {
        ...log.tiles,
        tank: { ...log.tiles.tank, capacity: 0, percent: null, daysLeft: null },
      },
    } as PowerLog
    expect(dieselTile(noTank)).toMatchObject({
      value: 'No dip yet',
      context: '860 L used 25 Nov (800 L a day before)',
      tone: 'emerald',
      note: { text: '₦11,974.23 per occupied room this month', over: false },
    })
    const empty = { ...log, days: [day('2026-11-25', null)] } as PowerLog
    expect(dieselTile(empty)).toMatchObject({
      value: 'No readings yet',
      context: 'Log the first day',
    })
  })
})

describe('overbooked attention', () => {
  it('says nothing when no channel oversold', () => {
    expect(overbookedAttention([], 'h1')).toEqual([])
  })

  it('opens the one booking, or the first of several', () => {
    const one = overbookedAttention([{ reservationId: 'r1', number: 'KVI-1043' }], 'h1')
    expect(one[0]).toMatchObject({
      title: 'A channel sold a room you no longer have',
      action: { label: 'Open reservation', search: { q: 'KVI-1043', hotel: 'h1' } },
    })
    const two = overbookedAttention(
      [
        { reservationId: 'r1', number: 'KVI-1043' },
        { reservationId: 'r2', number: 'KVI-1050' },
      ],
      'h1',
    )
    expect(two[0]?.title).toBe('Channels sold 2 rooms you no longer have')
    expect(two[0]?.detail).toContain('KVI-1043, KVI-1050')
  })
})

describe('blacklisted guest attention', () => {
  it('names the guest, the dates and the reason, and opens the reservation', () => {
    const items = blacklistedAttention(
      [
        {
          reservationId: 'r1',
          number: 'KVI-1044',
          guestName: 'Samuel Ogbu',
          arrival: '2026-12-12',
          departure: '2026-12-14',
          reason: 'Left without paying',
        },
      ],
      'h1',
    )
    expect(items).toEqual([
      expect.objectContaining({
        title: 'Blacklisted guest booked',
        detail: expect.stringContaining('Samuel Ogbu · '),
        action: expect.objectContaining({ search: { q: 'KVI-1044', hotel: 'h1' } }),
      }),
    ])
    expect(items[0]?.detail).toContain('Left without paying')
    expect(blacklistedAttention([], 'h1')).toEqual([])
  })
})
