import type { HomeDesk, HomeGroup, HomeHotel } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  basisOf,
  deskTiles,
  groupBasisOf,
  groupTiles,
  hotelTiles,
  occupancyOf,
  stripBasisOf,
  totalOf,
  wholeNaira,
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

  it('gives the GM occupancy, the last audit, approvals and exceptions, each opening its screen', () => {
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
      ['Occupancy tonight', '86.3%', '101 of 117 rooms · 16 left', '/tape-chart'],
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

  it('rounds occupancy to one decimal and never divides by zero', () => {
    expect(occupancyOf(101, 120)).toBe('84.2%')
    expect(occupancyOf(0, 0)).toBe('0%')
    expect(occupancyOf(120, 120)).toBe('100.0%')
  })

  it("words the owner's strip: which hotels, which day, and totals with a true minus", () => {
    const group: HomeGroup = {
      asOf: day.asOf,
      tonight: { sold: 0, sellable: 0 },
      lastDay: null,
      month: null,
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

  it('gives the owner the group: occupancy tonight, then ADR, RevPAR and revenue from closed days', () => {
    const closed = {
      occupied: 280,
      available: 382,
      occupancyPercent: '73.3',
      adr: '140132.40',
      revpar: '102714.50',
      revenue: '48600000.00',
    }
    const group: HomeGroup = {
      asOf: day.asOf,
      tonight: { sold: 280, sellable: 382 },
      lastDay: closed,
      month: {
        ...closed,
        occupancyPercent: '72.0',
        adr: '137450.00',
        revpar: '98964.49',
        revenue: '1463400000.00',
        from: '2026-11-01',
      },
      hotels: 4,
      closed: 4,
      date: '2026-11-24',
      count: 0,
      types: [],
    }
    expect(groupTiles(group).map((t) => [t.label, t.value, t.context, t.to])).toEqual([
      ['Occupancy tonight', '73.3%', '280 of 382 rooms · month 72.0%', '/tape-chart'],
      ['ADR', '₦140,132', 'Month ₦137,450', '/reports'],
      ['RevPAR', '₦102,715', 'Month ₦98,964', '/reports'],
      ['Revenue this month', '₦1463.4M', 'Last closed day ₦48.6M · before taxes', '/reports'],
    ])
    expect(groupBasisOf(group)).toBe('Last closed day 24 Nov · as of 17:50')
    // Before any hotel closes a day.
    const first = groupTiles({ ...group, lastDay: null, month: null, closed: 0, date: null })
    expect(first.slice(1).map((t) => t.value)).toEqual(['Not yet', 'Not yet', 'Not yet'])
    expect(first[0]?.context).toBe('280 of 382 rooms')
    expect(groupBasisOf({ ...group, closed: 0 })).toBe('No day closed yet · as of 17:50')
  })

  it('rounds whole naira half-up once, with a true minus', () => {
    expect(wholeNaira('140132.50')).toBe('₦140,133')
    expect(wholeNaira('999.49')).toBe('₦999')
    expect(wholeNaira('-1500.00')).toBe('−₦1,500')
  })
})
