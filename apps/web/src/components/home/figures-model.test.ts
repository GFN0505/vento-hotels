import type { HomeDesk, HomeGroup, HomeHotel } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  basisOf,
  deskTiles,
  groupBasisOf,
  groupTiles,
  hotelTiles,
  stripBasisOf,
  totalOf,
} from './figures-model'

const day = {
  hotel: {
    id: '0192f0a0-0000-7000-8000-000000000001',
    name: 'Kora Victoria Island',
    businessDate: '2026-11-25',
    timeZone: 'Africa/Lagos',
  },
  asOf: '2026-11-25T16:50:00.000Z',
  arrivals: { total: 38, checkedIn: 12, toCome: 26 },
  departures: { total: 31, checkedOut: 19, due: 12 },
  inHouse: { rooms: 89, guests: 164 },
  tonight: { sold: 101, sellable: 117, left: 16 },
}

describe("Home's figures", () => {
  it("says the basis: the hotel's business date and when the figures were read", () => {
    expect(basisOf(day)).toBe('Business date 25 Nov 2026 · as of 17:50')
  })

  it('gives front desk the day as progress, rooms left tonight and their shift', () => {
    const desk: HomeDesk = {
      ...day,
      shift: { state: 'open', number: 3, drawerName: 'Desk 1' },
      overbooked: null,
      blacklistedBookings: null,
    }
    const tiles = deskTiles(desk)
    expect(tiles.map((t) => [t.label, t.value, t.context])).toEqual([
      ['Arrivals', '38', '12 checked in · 26 to come'],
      ['Departures', '31', '19 checked out · 12 due'],
      ['In house', '89 rooms', '164 guests'],
      ['Rooms left tonight', '16', 'of 117 rooms to sell'],
      ['Your shift', 'Open', 'Shift 3 · Desk 1'],
    ])
    expect(tiles[0]).toMatchObject({ to: '/front-desk', search: { tab: 'arrivals' } })
    expect(tiles[1]?.progress).toEqual({ done: 19, of: 31, label: 'Checked out' })
    expect(deskTiles({ ...desk, shift: { state: 'none' } })[4]?.value).toBe('Not open')
    expect(deskTiles({ ...desk, shift: null })).toHaveLength(4)
  })

  it('gives the GM in house (not occupancy), the last audit, approvals and exceptions, each opening its screen', () => {
    const hotel: HomeHotel = {
      ...day,
      overbooked: null,
      blacklistedBookings: null,
      nightAudit: {
        lastClose: {
          businessDate: '2026-11-24',
          closedAt: '2026-11-25T00:01:00.000Z',
          closedByName: 'Ibrahim Musa',
        },
        running: false,
      },
      approvals: 2,
      exceptions: { date: '2026-11-24', count: 5 },
      discrepanciesOpen: null,
      urgentWorkOrders: null,
    }
    const tiles = hotelTiles(hotel)
    expect(tiles.map((t) => [t.label, t.value, t.context, t.to])).toEqual([
      ['Arrivals', '38', '12 checked in · 26 to come', '/front-desk'],
      ['Departures', '31', '19 checked out · 12 due', '/front-desk'],
      ['In house', '89 rooms', '164 guests', '/front-desk'],
      ['Night audit', '24 Nov', 'Closed 01:01 by Ibrahim Musa', '/night-audit'],
      ['Approvals waiting', '2', 'Waiting on you', '/approvals'],
      ['Exceptions yesterday', '5', 'Business date 24 Nov', '/leakage'],
    ])
    expect(tiles[5]?.search).toEqual({ date: '2026-11-24' })
    // Before the first audit, and for people who don't read the audit or leakage.
    const first = hotelTiles({
      ...hotel,
      nightAudit: { lastClose: null, running: false },
      exceptions: { date: null, count: 0 },
    })
    expect(first[3]?.value).toBe('Not run yet')
    expect(first[5]).toMatchObject({ context: 'No day closed yet', search: undefined })
    expect(hotelTiles({ ...hotel, nightAudit: null, exceptions: null })).toHaveLength(4)
  })

  it('adds open discrepancies and urgent work orders for those who read them (brick 13)', () => {
    const tiles = hotelTiles({
      ...day,
      nightAudit: null,
      approvals: 0,
      exceptions: null,
      discrepanciesOpen: 1,
      urgentWorkOrders: 0,
      overbooked: null,
      blacklistedBookings: null,
    })
    expect(tiles.slice(-2).map((t) => [t.label, t.value, t.context, t.tone, t.to])).toEqual([
      ['Discrepancies open', '1', 'Holds night audit until resolved', 'amber', '/leakage'],
      ['Urgent work orders', '0', 'None open', 'emerald', '/maintenance'],
    ])
  })

  it("words the owner's strip: which hotels, which day, and totals with a true minus", () => {
    const group: HomeGroup = {
      asOf: day.asOf,
      days: [],
      approvals: 0,
      hotels: 4,
      closed: 4,
      date: '2026-11-24',
      count: 3,
      types: [],
    }
    expect(stripBasisOf(group)).toBe('All 4 hotels · business date 24 Nov')
    expect(stripBasisOf({ ...group, date: null })).toBe(
      'All 4 hotels · each on its last closed day',
    )
    expect(stripBasisOf({ ...group, hotels: 1, closed: 0 })).toBe('Your hotel')
    const variance = { type: 'cash_variance', label: 'Cash variances', count: 3 } as const
    expect(totalOf({ ...variance, total: '-26000.00' })).toBe('−₦26,000.00')
    expect(totalOf({ ...variance, total: '86500.00' })).toBe('₦86,500.00')
    expect(totalOf({ ...variance, total: null })).toBeNull()
  })

  it("gives the owner the group's day, not its money: progress, in house, out of order, approvals", () => {
    const hotelDay = (id: string, businessDate: string, checkedIn: number, outOfOrder: number) => ({
      hotel: { id, name: id, businessDate, timeZone: 'Africa/Lagos' },
      arrivals: { total: 10, checkedIn, toCome: 10 - checkedIn },
      departures: { total: 4, checkedOut: 1, due: 3 },
      inHouse: { rooms: 30, guests: 41 },
      outOfOrder,
      lastClosed: '2026-11-24',
    })
    const group: HomeGroup = {
      asOf: day.asOf,
      days: [hotelDay('vi', '2026-11-25', 4, 0), hotelDay('ikeja', '2026-11-25', 6, 2)],
      approvals: 3,
      hotels: 2,
      closed: 2,
      date: '2026-11-24',
      count: 0,
      types: [],
    }
    expect(groupTiles(group).map((t) => [t.label, t.value, t.context, t.to])).toEqual([
      ['Arrivals', '20', '10 checked in · 10 to come', '/front-desk'],
      ['Departures', '8', '2 checked out · 6 due', '/front-desk'],
      ['In house', '60 rooms', '82 guests', '/front-desk'],
      ['Rooms out of order', '2', 'Across the hotels today', '/maintenance'],
      ['Approvals waiting', '3', 'Waiting on you', '/approvals'],
    ])
    expect(
      groupTiles(group)
        .map((t) => t.label)
        .join(' '),
    ).not.toMatch(/ADR|RevPAR|Revenue/)
    expect(groupBasisOf(group)).toBe('Business date 25 Nov · as of 17:50')
    const apart = {
      ...group,
      days: [hotelDay('vi', '2026-11-25', 4, 0), hotelDay('ikeja', '2026-11-24', 6, 0)],
    }
    expect(groupBasisOf(apart)).toBe("Each hotel's business date · as of 17:50")
  })
})
