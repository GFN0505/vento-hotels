import type { HomeWork } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { partsFor, roleView, workBasis } from './role-model'

const NOW = new Date('2026-11-25T20:30:00.000Z')

const base: HomeWork = {
  asOf: '2026-11-25T16:50:00.000Z',
  hotels: [
    {
      id: 'vi',
      name: 'Kora Victoria Island',
      businessDate: '2026-11-25',
      timeZone: 'Africa/Lagos',
    },
  ],
  approvals: 0,
  desk: null,
  pos: null,
  myTables: null,
  cashier: null,
  stores: null,
  finance: null,
  people: null,
  bookings: null,
  setup: null,
  hotel: null,
}

const words = (list: { title: string }[]) => list.map((item) => item.title)
const money = /₦|revenue|ADR|RevPAR|expected/i

describe("every role's Home", () => {
  it('asks for the parts each role shows, and nothing for roles with their own screens', () => {
    expect(partsFor('waiter', false)).toEqual(['myTables'])
    expect(partsFor('general_manager', false)).toEqual([
      'desk',
      'hotel',
      'pos',
      'people',
      'stores',
      'setup',
    ])
    expect(partsFor('front_desk', false)).toEqual(['desk', 'hotel', 'cashier'])
    expect(partsFor('owner', true)).toEqual(['finance', 'setup'])
    expect(partsFor('finance', true)).toEqual(['finance'])
    expect(partsFor('room_attendant', false)).toBeNull()
    expect(partsFor('waiter', true)).toBeNull()
  })

  it('says the basis: business date and time, or how many hotels', () => {
    expect(workBasis(base)).toBe('Business date 25 Nov 2026 · as of 17:50')
    const two = { ...base, hotels: [...base.hotels, { ...base.hotels[0], id: 'ikj' }] }
    expect(workBasis(two as HomeWork)).toBe('2 hotels · as of 17:50')
  })

  it("leads the F&B manager with open bills, names today's voids and bills past closing", () => {
    const v = roleView(
      'fnb_manager',
      {
        ...base,
        approvals: 1,
        pos: {
          openBills: 7,
          billed: 2,
          covers: 64,
          pastClosing: 1,
          ticketsAtPass: 3,
          oldestTicketAt: '2026-11-25T20:05:00.000Z',
          unavailable: 2,
          voids: 2,
          comps: 1,
          voidsBy: [{ name: 'Emeka Nwosu', voids: 2, comps: 1 }],
          outlets: [{ id: 'o1', name: 'Calabash restaurant', open: 5, covers: 48 }],
        },
        stores: {
          requisitions: { toIssue: 1, toIssueLate: 0, toApprove: 2, kitchenAndBar: 3 },
          deliveries: null,
          belowReorder: null,
          countsWaiting: null,
        },
      },
      NOW,
    )
    expect(v.hero).toMatchObject({ label: 'Open bills', value: '7', to: '/pos' })
    expect(v.tiles.map((t) => [t.label, t.value, t.context])).toEqual([
      ['Tickets at the pass', '3', 'Oldest 25 min'],
      ["86'd items", '2', 'Off the menu today'],
      ['Voids and comps today', '3', '2 voids · 1 comp'],
      ['Kitchen and bar requisitions', '3', 'Waiting to approve or issue'],
    ])
    expect(v.tiles[0]?.tone).toBe('amber')
    expect(words(v.needs)).toEqual([
      '1 bill open past closing',
      'Emeka Nwosu: 2 voids, 1 comp today',
      '1 approval waiting on you',
    ])
    expect(v.list?.rows[0]).toMatchObject({
      label: 'Calabash restaurant',
      search: { outlet: 'o1' },
    })
  })

  it('gives the waiter their tables, flagging a check open over 90 minutes', () => {
    const v = roleView(
      'waiter',
      {
        ...base,
        myTables: {
          open: 2,
          billed: 0,
          ticketsWaiting: 1,
          over90: 1,
          checks: [
            {
              id: 'c1',
              number: 41,
              place: 'Table 4',
              outletId: 'o1',
              covers: 3,
              status: 'open',
              openedAt: '2026-11-25T18:40:00.000Z',
              ticketsWaiting: 1,
            },
            {
              id: 'c2',
              number: 44,
              place: 'Room 308',
              outletId: 'o1',
              covers: 1,
              status: 'open',
              openedAt: '2026-11-25T20:10:00.000Z',
              ticketsWaiting: 0,
            },
          ],
        },
      },
      NOW,
    )
    expect(v.hero?.value).toBe('2')
    expect(v.tiles.map((t) => t.label)).toEqual(['Sent, not ready yet', 'Waiting for the bill'])
    expect(words(v.needs)).toEqual(['Table 4 open 1 h 50 min'])
    expect(v.needs[0]?.search).toEqual({ check: 'c1' })
    expect(v.list?.rows.map((r) => [r.label, r.value])).toEqual([
      ['Table 4', '1 h 50 min'],
      ['Room 308', '20 min'],
    ])
  })

  it('shows the cashier their shift and payments by count, never an amount', () => {
    const open = roleView('cashier', {
      ...base,
      cashier: {
        shift: {
          state: 'open',
          number: 12,
          drawerName: 'Desk 1',
          openedAt: '2026-11-25T06:02:00.000Z',
        },
        billsToSettle: 3,
        payments: [
          { method: 'cash', count: 4 },
          { method: 'bank_transfer', count: 2 },
        ],
      },
    })
    expect(open.hero).toMatchObject({ value: 'Open since 07:02', tone: 'emerald' })
    expect(open.tiles.map((t) => [t.label, t.value])).toEqual([
      ['Bills to settle', '3'],
      ['Payments taken', '6'],
    ])
    expect(JSON.stringify(open)).not.toMatch(money)
    const none = roleView('cashier', {
      ...base,
      cashier: { shift: { state: 'none' }, billsToSettle: null, payments: [] },
    })
    expect(none.hero).toMatchObject({
      value: 'Not open',
      action: { label: 'Open shift', to: '/cash' },
    })
    expect(none.needs[0]).toMatchObject({
      title: 'Open your shift',
      detail: 'Count your float to start taking payments.',
    })
  })

  it('leads the storekeeper with requisitions to issue, and says what is late or short', () => {
    const v = roleView('storekeeper', {
      ...base,
      stores: {
        requisitions: { toIssue: 4, toIssueLate: 1, toApprove: 2, kitchenAndBar: 3 },
        deliveries: { due: 2, late: 1, short: 1 },
        belowReorder: 6,
        countsWaiting: 0,
      },
    })
    expect(v.hero).toMatchObject({ value: '4', context: '2 more waiting for approval' })
    expect(v.tiles.map((t) => t.label)).toEqual([
      'Deliveries due today',
      'Below reorder level',
      'Counts waiting',
    ])
    expect(words(v.needs)).toEqual([
      '1 requisition from earlier days',
      '1 delivery overdue',
      '1 order delivered short',
    ])
  })

  it("leads finance with each hotel's night audit and lists the ones that didn't close", () => {
    const v = roleView('finance', {
      ...base,
      finance: {
        audits: [
          {
            hotelId: 'vi',
            name: 'Kora Victoria Island',
            businessDate: '2026-11-25',
            lastClosed: '2026-11-24',
            closed: true,
          },
          {
            hotelId: 'ikj',
            name: 'Kora Ikeja GRA',
            businessDate: '2026-11-25',
            lastClosed: '2026-11-22',
            closed: false,
          },
        ],
        paymentsNotMatched: 5,
        oldestPaymentDays: 4,
        overFlag: 2,
        unbalancedShifts: 1,
        billsToApprove: 3,
        billsOverdue: 0,
        billsDueThisWeek: 2,
      },
    })
    expect(v.hero).toMatchObject({ value: '1 of 2', progress: { done: 1, of: 2 } })
    expect(words(v.needs)).toEqual([
      "Night audit didn't run at Kora Ikeja GRA",
      '2 payments unmatched too long',
    ])
    expect(v.list?.rows.map((r) => r.value)).toEqual(['Closed', 'Not closed'])
    expect(JSON.stringify(v)).not.toMatch(money)
  })

  it('gives HR staff on duty against the roster and the payroll countdown', () => {
    const v = roleView('hr', {
      ...base,
      people: {
        staff: 25,
        missingDetails: 2,
        attendance: { rostered: 12, onDuty: 9, late: 1, absent: 2, onLeave: 1 },
        leaveWaiting: 3,
        payroll: [
          {
            entityName: 'Kora Hospitality Ltd',
            month: '2026-11',
            periodEnd: '2026-11-30',
            daysLeft: 5,
            status: 'draft',
          },
        ],
      },
    })
    expect(v.hero).toMatchObject({ value: '9 of 12', progress: { done: 9, of: 12 } })
    expect(v.tiles.map((t) => [t.label, t.value])).toEqual([
      ['Payroll · November', '5 days to go'],
      ['Leave waiting', '3'],
      ['Staff', '25'],
    ])
    expect(words(v.needs)).toEqual([
      'November payroll isn’t approved',
      '2 people missing bank or pension details',
      '2 people absent today',
    ])
  })

  it('gives revenue the bookings picture and failed pushes', () => {
    const v = roleView('revenue_manager', {
      ...base,
      bookings: {
        madeToday: 6,
        cancelledToday: 1,
        arrivalsToday: 38,
        inHouseTonight: 101,
        roomsLeft: [
          { name: 'Deluxe King', left: 0, sellable: 40 },
          { name: 'Executive Suite', left: 3, sellable: 10 },
        ],
        pushesFailed: 1,
        otaWaiting: 0,
      },
    })
    expect(v.hero).toMatchObject({ value: '6', context: '1 cancellation today' })
    expect(v.tiles.find((t) => t.label === 'Rooms left tonight')?.value).toBe('3')
    expect(words(v.needs)).toEqual(['1 rate push failed'])
    expect(v.list?.rows[0]).toMatchObject({ value: '0 left', tone: 'amber' })
    expect(JSON.stringify(v)).not.toMatch(money)
  })

  const desk = {
    arrivals: { total: 30, checkedIn: 4, toCome: 26 },
    departures: { total: 18, checkedOut: 6, due: 12 },
    inHouse: { rooms: 96, guests: 140 },
    tonight: { sold: 110, sellable: 120, left: 10 },
    roomsReady: 20,
    unassigned: 2,
    notReady: 4,
    idToCapture: 1,
    notCovered: 3,
    departuresWithBalance: 2,
    pastCheckOut: 0,
    outOfOrder: 1,
  }

  it('leads the front desk with arrivals to come, then what to chase and four tiles', () => {
    const v = roleView(
      'front_desk',
      {
        ...base,
        desk,
        cashier: {
          shift: { state: 'open', number: 3, drawerName: 'Desk 1', openedAt: base.asOf },
          billsToSettle: null,
          payments: [],
        },
        hotel: {
          nightAudit: null,
          exceptions: null,
          discrepanciesOpen: null,
          urgentWorkOrders: null,
          overbooked: [{ reservationId: 'r1', number: 'KVI-1001' }],
          blacklistedBookings: [],
        },
      },
      NOW,
    )
    expect(v.hero).toMatchObject({
      label: 'Arrivals to come',
      value: '26',
      context: '4 of 30 checked in · 12 departures due',
      progress: { done: 4, of: 30 },
    })
    expect(v.tiles.map((t) => [t.label, t.value, t.context])).toEqual([
      ['Rooms ready for arrivals', '20 of 26', '6 still to get ready'],
      ['Departures with a balance', '2', 'of 12 still due out'],
      ['Rooms left tonight', '10', 'of 120 rooms to sell'],
      ['Your shift', 'Open', 'Shift 3 · Desk 1'],
    ])
    expect(words(v.needs)).toEqual([
      '2 arrivals without a room',
      '3 arrivals not paid for yet',
      '1 ID photo still to capture',
      '2 departures with a balance',
      'A channel sold a room you no longer have',
    ])
  })

  it("gives the GM the day's three figures, the hotel's watch list and at most four tiles", () => {
    const v = roleView(
      'general_manager',
      {
        ...base,
        approvals: 2,
        desk,
        hotel: {
          nightAudit: {
            lastClose: {
              businessDate: '2026-11-24',
              closedAt: '2026-11-25T00:12:00.000Z',
              closedByName: 'Ibrahim Musa',
            },
            running: false,
          },
          exceptions: { date: '2026-11-24', count: 3 },
          discrepanciesOpen: 1,
          urgentWorkOrders: 1,
          overbooked: [],
          blacklistedBookings: [],
        },
        pos: {
          openBills: 7,
          billed: 2,
          covers: 64,
          pastClosing: 0,
          ticketsAtPass: 0,
          oldestTicketAt: null,
          unavailable: 0,
          voids: 0,
          comps: 0,
          voidsBy: [],
          outlets: [],
        },
        people: {
          staff: 25,
          missingDetails: null,
          attendance: { rostered: 12, onDuty: 9, late: 1, absent: 2, onLeave: 1 },
          leaveWaiting: null,
          payroll: null,
        },
        setup: {
          invitesPending: 1,
          devicesQuiet: 0,
          hotelsWithoutDevices: [],
          hotelsNotLive: 0,
          modulesOff: 0,
          members: 9,
        },
      },
      NOW,
    )
    expect(v.hero?.parts?.map((p) => [p.label, p.value, p.context])).toEqual([
      ['Arrivals', '30', '4 checked in · 26 to come'],
      ['Departures', '18', '6 checked out · 12 due'],
      ['In house', '96', 'rooms · 140 guests'],
    ])
    expect(v.tiles.map((t) => [t.label, t.value])).toEqual([
      ['Night audit', '24 Nov'],
      ['Exceptions yesterday', '3'],
      ['Open bills', '7'],
      ['Staff on duty', '9 of 12'],
    ])
    expect(v.tiles[0]?.context).toBe('Closed 01:12 by Ibrahim Musa')
    expect(words(v.needs)).toEqual([
      '2 arrivals without a room',
      '2 departures with a balance',
      '1 room discrepancy open',
      '1 urgent work order',
      '2 approvals waiting on you',
      '1 invite not accepted yet',
    ])
  })

  it('tells those who run a hotel when the business date is behind the calendar', () => {
    const v = roleView('general_manager', base, new Date('2026-11-27T09:00:00.000Z'))
    expect(words(v.needs)).toEqual(['Business date is behind'])
    expect(v.needs[0]?.to).toBe('/night-audit')
  })

  it("gives the owner on All hotels what needs her: approvals, audits that didn't run, shifts", () => {
    const v = roleView(
      'owner',
      {
        ...base,
        approvals: 1,
        hotels: [
          ...base.hotels,
          {
            id: 'ikj',
            name: 'Kora Ikeja GRA',
            businessDate: '2026-11-23',
            timeZone: 'Africa/Lagos',
          },
        ],
        finance: {
          audits: [
            {
              hotelId: 'vi',
              name: 'Kora Victoria Island',
              businessDate: '2026-11-25',
              lastClosed: '2026-11-24',
              closed: true,
            },
            {
              hotelId: 'ikj',
              name: 'Kora Ikeja GRA',
              businessDate: '2026-11-23',
              lastClosed: '2026-11-22',
              closed: false,
            },
          ],
          paymentsNotMatched: null,
          oldestPaymentDays: null,
          overFlag: 2,
          unbalancedShifts: 2,
          billsToApprove: null,
          billsOverdue: null,
          billsDueThisWeek: null,
        },
      },
      NOW,
      true,
    )
    expect(v.hero).toBeNull()
    expect(v.tiles).toEqual([])
    expect(words(v.needs)).toEqual([
      '1 approval waiting on you',
      "Night audit didn't run at Kora Ikeja GRA",
      '2 cashier shifts with a difference',
    ])
  })

  it('drops tiles for parts the server left out, and is calm when nothing needs the person', () => {
    const gm = roleView('general_manager', base, NOW)
    expect(gm).toEqual({ hero: null, tiles: [], needs: [], list: null })
    expect(roleView('storekeeper', base).tiles).toEqual([])
  })

  it('leads the group admin with setup health', () => {
    const v = roleView(
      'group_admin',
      {
        ...base,
        setup: {
          invitesPending: 2,
          devicesQuiet: 1,
          hotelsWithoutDevices: [{ id: 'ikj', name: 'Kora Ikeja GRA' }],
          hotelsNotLive: 1,
          modulesOff: 3,
          members: 12,
        },
      },
      NOW,
      true,
    )
    expect(v.tiles.map((t) => t.label)).toEqual([
      'Invites pending',
      'Devices quiet',
      'Hotels not live',
      'Modules off',
    ])
    expect(words(v.needs)).toEqual([
      '2 invites not accepted yet',
      '1 device not seen for a day',
      'No shared devices',
    ])
  })
})
