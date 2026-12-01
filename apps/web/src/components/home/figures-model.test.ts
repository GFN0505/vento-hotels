import type { HomeDesk, HomeGroup, HomeHotel } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { basisOf, deskTiles, hotelTiles, occupancyOf, stripBasisOf, totalOf } from './figures-model'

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
    const desk: HomeDesk = { ...day, shift: { state: 'open', number: 3, drawerName: 'Desk 1' } }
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

  it('rounds occupancy to one decimal and never divides by zero', () => {
    expect(occupancyOf(101, 120)).toBe('84.2%')
    expect(occupancyOf(0, 0)).toBe('0%')
    expect(occupancyOf(120, 120)).toBe('100.0%')
  })

  it("words the owner's strip: which hotels, which day, and totals with a true minus", () => {
    const group: HomeGroup = {
      asOf: day.asOf,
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
})
