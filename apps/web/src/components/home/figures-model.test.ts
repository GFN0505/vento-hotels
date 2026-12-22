import type { HomeGroup } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  basisOf,
  discrepancyTile,
  groupBasisOf,
  groupTiles,
  stripBasisOf,
  totalOf,
  urgentTile,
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

  it('words open discrepancies and urgent work orders (brick 13)', () => {
    expect(
      [discrepancyTile(1), urgentTile(0, null)].map((t) => [
        t.label,
        t.value,
        t.context,
        t.tone,
        t.to,
      ]),
    ).toEqual([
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
