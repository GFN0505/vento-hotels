// The booking site's payment lines and states (Stage 4 brick 2), drawn without a browser.
import type { SiteBooking, SitePay } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { confirmLabel, payLines, renderDone, renderManage } from './render'

const pay: SitePay = {
  kind: 'deposit',
  now: '81000.00',
  nowText: '₦81,000.00',
  fee: '1315.00',
  feeText: '₦1,315.00',
  charge: '82315.00',
  chargeText: '₦82,315.00',
  later: '189000.00',
  laterText: '₦189,000.00',
}

const booking = (
  payment: Partial<NonNullable<SiteBooking['payment']>> | null,
  status = 'confirmed',
) =>
  ({
    number: 'VI-2612-0001',
    manageToken: 'AAAAAAAAAAAAAAAA',
    status,
    firstName: 'Ada',
    hotel: {
      name: 'Kora Victoria Island',
      address: null,
      phone: null,
      whatsapp: null,
      checkInTime: '14:00',
    },
    arrival: '2026-12-20',
    departure: '2026-12-23',
    nights: 3,
    rooms: 1,
    adults: 2,
    children: 0,
    roomTypeName: 'Deluxe King',
    planName: 'Best available',
    total: '270000.00',
    totalText: '₦270,000.00',
    cancellation: 'Free cancellation until Fri 18 Dec, 14:00',
    canCancel: true,
    payment: payment && {
      kind: 'deposit',
      status: 'awaiting',
      now: '81000.00',
      nowText: '₦81,000.00',
      chargeText: '₦82,315.00',
      feeText: '₦1,315.00',
      laterText: '₦189,000.00',
      paidText: '₦0.00',
      holdUntil: '2026-12-08T13:32:00.000Z',
      holdUntilText: '14:32',
      checkout: 'waiting',
      demo: false,
      bookAgain: '/book/kora-victoria-island',
      ...payment,
    },
  }) as SiteBooking

describe('the payment step', () => {
  it('shows the deposit, the fee and the button', () => {
    const html = payLines(pay, false)
    expect(html).toContain('Pay ₦81,000.00 now (deposit) · ₦189,000.00 at the hotel')
    expect(html).toContain('Paystack fee ₦1,315.00')
    expect(confirmLabel(pay)).toBe('Confirm and pay ₦82,315.00')
  })

  it('says non-refundable plans are paid now, and leaves out a fee the hotel pays', () => {
    const html = payLines({ ...pay, kind: 'full', fee: '0.00', feeText: '₦0.00' }, true)
    expect(html).toContain('Non-refundable · paid now · ₦81,000.00')
    expect(html).not.toContain('Paystack fee')
  })

  it('pays at the hotel without a payment', () => {
    expect(payLines(null, false)).toContain('Pay at the hotel on arrival')
    expect(confirmLabel(null)).toBe('Confirm booking · Pay at the hotel')
  })
})

describe('the booking page', () => {
  it('holds an unpaid booking with Try again, and the demo checkout on demo servers', () => {
    const html = renderManage(booking({ demo: true }))
    expect(html).toContain('Pay ₦82,315.00 by 14:32 to keep this booking.')
    expect(html).toContain('data-pay-again')
    expect(html).toContain('Demo Paystack')
    expect(html).not.toContain('data-cancel')
    expect(renderManage(booking({ checkout: 'failed' }))).toContain(
      "The payment didn't go through.",
    )
  })

  it('says paid and what is due at the hotel', () => {
    const done = renderDone(booking({ status: 'paid', paidText: '₦81,000.00' }), '/book/manage/x')
    expect(done).toContain('Paid ₦81,000.00 · ₦189,000.00 due at the hotel.')
  })

  it('offers Book again after a release, and says a late payment is refunded or rebooked', () => {
    const released = renderManage(booking({ status: 'released' }, 'cancelled'))
    expect(released).toContain('Booking released')
    expect(released).toContain('href="/book/kora-victoria-island"')
    const late = renderManage(booking({ status: 'released', paidText: '₦81,000.00' }, 'cancelled'))
    expect(late).toContain('arrived after the booking was released')
  })
})
