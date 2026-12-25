import type { ReservationDetail } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { clockWords, confirmationText } from './confirmation'
import {
  cancellationLine,
  cancellationShort,
  cancellingNowLine,
  datesSummary,
  depositShort,
  saidPaidLine,
  stayRange,
} from './format'

const ID = '019a0000-0000-7000-8000-000000000001'

function detail(overrides: Partial<ReservationDetail> = {}): ReservationDetail {
  return {
    id: ID,
    number: 'VI-2611-0483',
    group: null,
    status: 'confirmed',
    version: 1,
    end: null,
    penalties: [],
    actions: {
      modify: true,
      cancel: true,
      noShow: false,
      roomMove: true,
      blocked: null,
      canManage: true,
      canWaive: false,
      checkIn: false,
      checkInBlocked: null,
      reverseCheckIn: false,
      printCard: false,
    },
    source: 'phone',
    guarantee: 'deposit',
    corporate: null,
    travelAgent: null,
    notes: null,
    quotedTotal: '617400.00',
    paid: '0.00',
    depositDue: { amount: '205800.00', dueAt: '2026-11-27T09:32:00.000Z' },
    sitePayment: null,
    saidPaid: null,
    freeHold: null,
    bookedAt: '2026-11-25T09:32:00.000Z',
    bookedOnBusinessDate: '2026-11-25',
    bookedByName: 'Chiamaka Eze',
    property: {
      id: ID,
      name: 'Kora Victoria Island',
      address: 'Plot 1412 Ahmadu Bello Way, Victoria Island',
      checkInTime: '14:00',
      timeZone: 'Africa/Lagos',
      businessDate: '2026-11-25',
      archived: false,
    },
    guest: {
      id: ID,
      title: 'Ms',
      firstName: 'Sarah',
      lastName: 'Collins',
      maskedPhone: '+44 770 ••• 0123',
      maskedEmail: null,
      canShowContact: true,
      vip: false,
      blacklistReason: null,
      nationality: 'GB',
    },
    stays: [
      {
        id: ID,
        version: 1,
        room: null,
        status: 'confirmed',
        checkIn: null,
        earlierRooms: [],
        roomTypeId: ID,
        roomTypeName: 'Deluxe King',
        arrival: '2026-12-09',
        departure: '2026-12-12',
        adults: 1,
        children: 0,
        terms: {
          planName: 'Bed & breakfast',
          planCode: 'BB',
          mealPlan: 'bed_breakfast',
          mealAllocation: '18000.00',
          cancellation: { kind: 'free_until', hours: 48, penalty: { kind: 'first_night' } },
          deposit: { kind: 'first_night', due: { kind: 'within_hours', hours: 48 } },
          pricesIncludeTaxes: false,
        },
        cancellation: {
          kind: 'free_until',
          deadline: '2026-12-07T13:00:00.000Z',
          penalty: '205800.00',
          penaltyKind: 'first_night',
          percent: null,
        },
        discount: null,
        restrictionOverride: null,
        nights: [],
        totals: { net: '0', lines: [], rounding: '0', total: '617400.00' },
      },
    ],
    taxesSetUp: true,
    transferAccount: {
      bankName: 'Zenith Bank',
      accountNumber: '0123454471',
      accountName: 'Kora Hospitality Ltd',
    },
    activity: [],
    canAudit: true,
    channel: null,
    blacklistedGuestBooked: false,
    ...overrides,
  }
}

describe('money a guest said they sent (B10)', () => {
  const said = { amount: '140000.00', at: '2026-12-25T17:56:00.000Z' }
  const words = (split: { kept: string; back: string } | null, ended = true) =>
    saidPaidLine({ ...said, split }, ended, 'Africa/Lagos')

  it('says where to look, then what to do if it still arrives', () => {
    expect(words(null, false)).toMatch(
      /^The guest said they sent ₦140,000.00 on 25 Dec 2026, 18:56\. Look for it/,
    )
    expect(words({ kept: '140000.00', back: '0.00' })).toContain('the hotel keeps it')
    expect(words({ kept: '0.00', back: '140000.00' })).toContain('refund all of it')
    expect(words({ kept: '40000.00', back: '100000.00' })).toContain(
      'refund ₦100,000.00 and forfeit ₦40,000.00',
    )
    expect(words(null)).toContain("wasn't confirmed before the booking ended")
  })
})

describe('the copied confirmation', () => {
  it('reads as the spec’s WhatsApp message', () => {
    expect(confirmationText(detail()).text).toBe(
      'Kora Victoria Island: Hello Sarah, your booking is confirmed. Deluxe King, Bed & breakfast, 9–12 Dec 2026 · 3 nights, ₦617,400.00 incl. taxes. Confirmation VI-2611-0483. To guarantee your room, please pay a deposit of ₦205,800.00 by 27 Nov 2026 to Zenith Bank 0123454471 (Kora Hospitality Ltd) with reference VI-2611-0483. Free cancellation until 7 Dec 2026, 14:00. Check-in from 2pm at Plot 1412 Ahmadu Bello Way, Victoria Island.',
    )
  })

  it('leaves the deposit out when none is due', () => {
    const text = confirmationText(detail({ depositDue: null })).text
    expect(text).not.toMatch(/deposit/)
  })

  it('asks for payment in full on a non-refundable plan', () => {
    const base = detail()
    const stay = base.stays[0]
    if (!stay) throw new Error('no stay')
    const result = confirmationText({
      ...base,
      depositDue: { amount: '496125.00', dueAt: base.bookedAt },
      stays: [
        {
          ...stay,
          terms: {
            ...stay.terms,
            cancellation: { kind: 'non_refundable' },
            deposit: { kind: 'full_stay', due: { kind: 'at_booking' } },
          },
          cancellation: { kind: 'non_refundable', penalty: '496125.00' },
        },
      ],
    })
    expect(result.text).toContain('Paid in full at booking: please pay ₦496,125.00 to Zenith Bank')
    expect(result.text).toContain('This booking is non-refundable.')
  })

  it('says the hotel will send payment details when it has no transfer account', () => {
    const result = confirmationText(detail({ transferAccount: null }))
    expect(result.noTransferAccount).toBe(true)
    expect(result.text).toContain('by 27 Nov 2026. The hotel will send payment details.')
  })
})

describe('reservation formats', () => {
  it('writes stays, deposits and cancellation the way the spec does', () => {
    expect(stayRange('2026-12-09', '2026-12-12')).toBe('9–12 Dec 2026')
    expect(stayRange('2026-11-28', '2026-12-02')).toBe('28 Nov–2 Dec 2026')
    expect(stayRange('2026-12-30', '2027-01-02')).toBe('30 Dec 2026–2 Jan 2027')
    expect(datesSummary('2026-12-09', '2026-12-12', 1, 0)).toBe(
      'Wed 9 Dec → Sat 12 Dec 2026 · 3 nights · 1 adult',
    )
    const before = new Date('2026-11-25T12:00:00Z')
    expect(
      depositShort(
        { amount: '205800.00', dueAt: '2026-11-27T09:32:00.000Z' },
        'Africa/Lagos',
        before,
      ),
    ).toBe('₦205,800.00 due 27 Nov')
    expect(
      depositShort(
        { amount: '205800.00', dueAt: '2026-11-27T09:32:00.000Z' },
        'Africa/Lagos',
        new Date('2026-11-28T00:00:00Z'),
      ),
    ).toBe('₦205,800.00 overdue')
    const stay = detail().stays[0]
    if (stay) {
      expect(cancellationLine(stay.cancellation, 'Africa/Lagos', before)).toBe(
        'Free until Mon 7 Dec 2026, 14:00. After that, or no-show: first night, ₦205,800.00.',
      )
    }
    expect(clockWords('14:00')).toBe('2pm')
    expect(clockWords('13:30')).toBe('1:30pm')
  })
})

describe('cancelling now', () => {
  const c = {
    kind: 'free_until' as const,
    deadline: '2026-12-07T13:00:00.000Z',
    penalty: '205800.00',
    penaltyKind: 'first_night' as const,
    percent: null,
  }
  it('is free until the deadline', () => {
    expect(cancellingNowLine(c, 'Africa/Lagos', new Date('2026-12-01T00:00:00Z'))).toBe(
      'Cancelling now is free until 7 Dec 2026, 14:00. After that: first night, ₦205,800.00.',
    )
  })
  it('says the free window ended once it has passed', () => {
    expect(cancellingNowLine(c, 'Africa/Lagos', new Date('2026-12-07T13:00:00Z'))).toBe(
      'Free cancellation ended 7 Dec 2026, 14:00. Cancelling now charges first night, ₦205,800.00.',
    )
  })
  it('never says it ended when the booking was made after the deadline (round 2, N7)', () => {
    const now = new Date('2026-12-08T10:00:00Z')
    expect(cancellingNowLine(c, 'Africa/Lagos', now, '2026-12-08T09:00:00.000Z')).toBe(
      'No free cancellation · cancelling charges first night, ₦205,800.00.',
    )
    // Booked before it: the window was real, and ended.
    expect(cancellingNowLine(c, 'Africa/Lagos', now, '2026-12-01T09:00:00.000Z')).toMatch(
      /^Free cancellation ended 7 Dec 2026, 14:00\./,
    )
  })
})

// Fix brief D5: a same-day arrival's free-cancellation deadline has already passed.
describe('cancellation once the free window has passed', () => {
  const policy = {
    kind: 'free_until' as const,
    hours: 48,
    penalty: { kind: 'first_night' as const },
  }
  const deposit = { kind: 'first_night' as const, due: { kind: 'at_booking' as const } }
  const deadline = new Date('2026-12-21T13:00:00Z')
  const stay = { firstNightIncl: '140000.00', totalIncl: '280000.00' }
  it('says so on the Room & rate card, with what cancelling charges', () => {
    expect(
      cancellationShort(
        policy,
        deposit,
        deadline,
        'Africa/Lagos',
        stay,
        new Date('2026-12-23T09:00:00Z'),
      ),
    ).toBe('no free cancellation · cancelling charges first night, ₦140,000.00')
    expect(
      cancellationShort(
        { ...policy, penalty: { kind: 'percent_of_stay', percent: '50' } },
        deposit,
        deadline,
        'Africa/Lagos',
        stay,
        new Date('2026-12-23T09:00:00Z'),
      ),
    ).toBe('no free cancellation · cancelling charges 50% of the stay, ₦140,000.00')
  })
  it('still offers the free window before the deadline', () => {
    expect(
      cancellationShort(
        policy,
        deposit,
        deadline,
        'Africa/Lagos',
        stay,
        new Date('2026-12-20T09:00:00Z'),
      ),
    ).toBe('free cancellation until 21 Dec 14:00')
  })
  it('says so in the summary', () => {
    const c = {
      kind: 'free_until' as const,
      deadline: deadline.toISOString(),
      penalty: '140000.00',
      penaltyKind: 'first_night' as const,
      percent: null,
    }
    expect(cancellationLine(c, 'Africa/Lagos', new Date('2026-12-23T09:00:00Z'))).toBe(
      'No free cancellation: cancelling or no-show charges first night, ₦140,000.00.',
    )
  })
})
