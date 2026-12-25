import type { PaymentOptions } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { Line } from '../../folio/format'
import { dueAtBooking, payAtBookingProblem } from './pay-at-booking'

const options = {
  hotel: { id: 'h', name: 'Kora Victoria Island', businessDate: '2026-12-23' },
  shift: { id: 's', number: 1, drawerName: 'Desk 1' },
  shiftElsewhere: null,
  cash: { on: true, foreign: [] },
  transfer: { on: true, accounts: [] },
  pos: { on: true, terminals: [{ id: 't', label: 'Moniepoint · Desk 1', atMyDrawer: true }] },
  fx: [],
  paystack: null,
} as unknown as PaymentOptions

const line = (patch: Partial<Line>): Line => ({
  id: crypto.randomUUID(),
  tender: 'cash',
  amount: '',
  reference: '',
  terminalId: 't',
  tendered: '',
  sender: '',
  market: false,
  marketReason: '',
  manual: false,
  ...patch,
})

const nrf = {
  deposit: { amount: '280000.00', dueAt: '2026-12-23T10:00:00Z' },
  terms: { deposit: { kind: 'full_stay', due: { kind: 'at_booking' } } },
} as never

describe('a rate paid at booking (decision 0053)', () => {
  it('asks for the deposit now on Non-refundable, never on a deposit due later or a company', () => {
    expect(dueAtBooking(nrf, {})).toBe('280000.00')
    const later = {
      deposit: { amount: '140000.00', dueAt: '2026-12-25T10:00:00Z' },
      terms: { deposit: { kind: 'first_night', due: { kind: 'within_hours', hours: 48 } } },
    } as never
    expect(dueAtBooking(later, {})).toBeUndefined()
    expect(
      dueAtBooking(nrf, { corporate: { billable: true, paysFor: 'room_nights' } as never }),
    ).toBeUndefined()
  })

  it('books only with cash or POS covering it', () => {
    expect(payAtBookingProblem([], options, '280000.00')).toBe(
      'This rate is paid at booking. Take ₦280,000.00 by cash or POS.',
    )
    expect(
      payAtBookingProblem(
        [line({ tender: 'bank_transfer', amount: '280000' })],
        options,
        '280000.00',
      ),
    ).toMatch(/^A transfer typed here isn’t confirmed/)
    expect(payAtBookingProblem([line({ amount: '200000' })], options, '280000.00')).toBe(
      '₦80,000.00 more to take: this rate is paid at booking.',
    )
    expect(
      payAtBookingProblem(
        [line({ amount: '200000' }), line({ tender: 'pos_terminal', amount: '80000' })],
        options,
        '280000.00',
      ),
    ).toBeUndefined()
    expect(payAtBookingProblem([], { ...options, shift: null } as never, '1.00')).toMatch(
      /Open a shift/,
    )
  })
})
