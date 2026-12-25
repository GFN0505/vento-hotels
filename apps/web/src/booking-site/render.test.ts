// The booking site's payment lines and states (Stage 4 brick 2), drawn without a browser.
import type { SiteBooking, SitePay, SitePlan, SiteReserve, SiteTransfer } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { confirmLabel, payLines, renderDone, renderManage } from './render'
import { offered, payFor, planPayWords, renderChoice } from './reserve'
import { liveTransfer, renderSaidPaid, renderTransfer, SAID_PAID } from './transfer'

const pay: SitePay = {
  rail: 'paystack',
  kind: 'deposit',
  now: '81000.00',
  nowText: '₦81,000.00',
  fee: '1315.00',
  feeText: '₦1,315.00',
  charge: '82315.00',
  chargeText: '₦82,315.00',
  later: '189000.00',
  laterText: '₦189,000.00',
  holdText: null,
}

const byTransfer: SitePay = {
  ...pay,
  rail: 'transfer',
  fee: '0.00',
  feeText: '₦0.00',
  charge: '81000.00',
  chargeText: '₦81,000.00',
  holdText: '2 hours',
}

const transfer = (patch: Partial<SiteTransfer> = {}): SiteTransfer => ({
  status: 'awaiting',
  kind: 'deposit',
  amount: '81000.00',
  amountText: '₦81,000.00',
  laterText: '₦189,000.00',
  account: {
    bankName: 'Zenith Bank',
    accountNumber: '0123454471',
    accountName: 'Kora Hospitality Ltd',
  },
  reference: 'VI-2612-0001',
  holdUntil: '2026-12-08T15:30:00.000Z',
  holdUntilText: '16:30',
  saidPaidAt: null,
  whatsAppUrl: 'https://wa.me/2348012345678?text=Hello',
  bookAgain: '/book/kora-victoria-island',
  ...patch,
})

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
    transfer: null,
  }) as SiteBooking

const held = (patch: Partial<SiteTransfer> = {}, status = 'confirmed') => ({
  ...booking(null, status),
  transfer: transfer(patch),
})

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

describe('pay by transfer', () => {
  it('asks for the transfer at checkout with the hold time and no fee', () => {
    const html = payLines(byTransfer, false)
    expect(html).toContain(
      'Pay ₦81,000.00 now by bank transfer (deposit) · ₦189,000.00 at the hotel',
    )
    expect(html).toContain('We hold your booking for 2 hours while you transfer.')
    expect(html).not.toContain('Paystack')
    expect(confirmLabel(byTransfer)).toBe('Confirm booking · Pay by transfer')
    expect(payLines({ ...byTransfer, kind: 'full' }, false)).toContain(
      'Pay ₦81,000.00 now by bank transfer (full payment)',
    )
  })

  it("shows the hotel's account, the description to use and I've paid while awaiting", () => {
    const b = held()
    const html = renderTransfer(b, b.transfer)
    expect(html).toContain('Almost done, Ada')
    expect(html).toContain('Transfer ₦81,000.00 by 16:30 to keep your booking.')
    expect(html).toContain('0123454471')
    expect(html).toContain('Kora Hospitality Ltd')
    expect(html).toContain('as your transfer description')
    expect(html).toContain('aria-label="Copy account number"')
    expect(html).toContain(
      'href="https://wa.me/2348012345678?text=Hello" target="_blank" rel="noopener" data-paid',
    )
    expect(html).toContain('data-cancel')
  })

  it("uses a button without the hotel's WhatsApp, and never another site's link", () => {
    const none = held({ whatsAppUrl: null })
    expect(renderTransfer(none, none.transfer)).toContain('<button type="button" data-paid')
    const odd = held({ whatsAppUrl: 'https://example.com/x' })
    expect(renderTransfer(odd, odd.transfer)).not.toContain('example.com')
  })

  it("thanks the guest once they've said they paid", () => {
    const b = held({ saidPaidAt: '2026-12-08T14:10:00.000Z' })
    const html = renderTransfer(b, b.transfer, { manageHref: '/book/manage/x' })
    expect(html).toContain(SAID_PAID)
    expect(html).not.toContain("I've paid<")
    expect(html).toContain('href="/book/manage/x"')
    expect(renderSaidPaid(b.transfer)).toContain('Message the hotel on WhatsApp')
  })

  it('says booked and what is left to pay once the hotel confirms', () => {
    const b = held({ status: 'confirmed' })
    expect(liveTransfer(b)).toBeNull()
    expect(renderDone(b, '/book/manage/x')).toContain(
      'Paid ₦81,000.00 by transfer · ₦189,000.00 due at the hotel.',
    )
    expect(renderManage(b)).toContain("You're booked, Ada")
  })

  it('offers Book again and the hotel to call after a release', () => {
    const b = {
      ...held({ status: 'released' }, 'cancelled'),
      hotel: { ...booking(null).hotel, phone: '+234 801 234 5678' },
    }
    const html = renderTransfer(b, b.transfer)
    expect(html).toContain('Booking released')
    expect(html).toContain("released because the transfer wasn't confirmed in time")
    expect(html).toContain('href="/book/kora-victoria-island"')
    expect(html).toContain('Paid already? Call the hotel on')
    expect(html).not.toContain('0123454471')
  })

  it('falls back to the usual page when the hold ended', () => {
    expect(liveTransfer(held({ status: 'ended' }))).toBeNull()
  })

  it('escapes what the server sends', () => {
    const b = held({
      account: { bankName: '<b>Bank</b>', accountNumber: '1', accountName: 'A & B' },
    })
    const html = renderTransfer(b, b.transfer)
    expect(html).toContain('&lt;b&gt;Bank&lt;/b&gt;')
    expect(html).toContain('A &amp; B')
  })
})

describe('reserve free or guarantee', () => {
  const plan = {
    ratePlanId: 'p1',
    name: 'Best available',
    cancellation: 'x',
    nonRefundable: false,
    byRooms: [{ rooms: 1, total: '270000.00', totalText: '₦270,000.00', pay: byTransfer }],
  } as unknown as SitePlan
  const reserve = (patch: Partial<SiteReserve> = {}): SiteReserve => ({
    free: { heldUntilText: '18:00, Sun 20 Dec', words: 'Nothing to pay now.' },
    guarantee: { words: 'Held all night.', requiredText: null },
    ...patch,
  })
  const freeHold = (patch: Partial<NonNullable<SiteBooking['freeHold']>> = {}) => ({
    status: 'holding' as const,
    untilText: '18:00 today',
    lateChoices: [],
    bookAgain: null,
    ...patch,
  })
  const with_ = (patch: Partial<SiteBooking>, status = 'confirmed') =>
    ({
      ...booking(null, status),
      freeHold: null,
      refund: null,
      cancelCharge: null,
      ...patch,
    }) as SiteBooking

  it('offers both, with what each costs now', () => {
    expect(offered(reserve(), plan)).toEqual(['free', 'guarantee'])
    const html = renderChoice(reserve(), plan, 'free', byTransfer)
    expect(html).toContain('value="free" checked')
    expect(html).toContain('Nothing now')
    expect(html).toContain('₦81,000.00 now')
    expect(payFor(byTransfer, 'free')).toBeNull()
    expect(planPayWords(reserve(), plan)).toBe('Reserve free, or pay ₦81,000.00 to guarantee it')
  })

  it('asks only for the guarantee on busy dates, and says why', () => {
    const busy = reserve({
      free: null,
      guarantee: { words: 'Held all night.', requiredText: 'The hotel is <busy>.' },
    })
    expect(offered(busy, plan)).toEqual(['guarantee'])
    const html = renderChoice(busy, plan, 'guarantee', byTransfer)
    expect(html).not.toContain('Reserve free')
    expect(html).toContain('The hotel is &lt;busy&gt;.')
  })

  it('asks when a late guest will arrive, on the arrival day only', () => {
    const early = renderManage(with_({ freeHold: freeHold() }))
    expect(early).toContain('Your room is held until 18:00 today.')
    expect(early).not.toContain('still coming')
    const today = renderManage(with_({ freeHold: freeHold({ lateChoices: ['20:00', '21:00'] }) }))
    expect(today).toContain('still coming')
    expect(today).toContain('<option>21:00</option>')
  })

  it('says a room was released at the cut-off, with Book again', () => {
    const html = renderManage(
      with_({ freeHold: freeHold({ status: 'released', bookAgain: '/book/vi' }) }, 'cancelled'),
    )
    expect(html).toContain('Room released')
    expect(html).toContain('Nothing to pay.')
    expect(html).toContain('href="/book/vi"')
  })

  it('says what cancelling costs before it happens', () => {
    const late = with_({
      cancelCharge: { amount: '81000.00', amountText: '₦81,000', refundText: '₦20,000' },
    } as Partial<SiteBooking>)
    expect(renderManage(late, true)).toContain('The hotel keeps ₦81,000 and refunds ₦20,000.')
    expect(renderManage(with_({}), true)).toContain('Your room goes back on sale.')
  })

  it('says a no-show is over, with what is owed back', () => {
    const html = renderManage(
      with_({ refund: { status: 'due', amountText: '₦81,000', whatsAppUrl: null } }, 'no_show'),
    )
    expect(html).toContain('We missed you')
    expect(html).toContain('₦81,000 back')
    expect(html).not.toContain('data-cancel')
  })

  it("asks for the guest's account while a refund is due, and never links elsewhere", () => {
    const due = (whatsAppUrl: string) =>
      renderManage(
        with_({ refund: { status: 'due', amountText: '₦81,000', whatsAppUrl } }, 'cancelled'),
      )
    expect(due('https://wa.me/234?text=x')).toContain('Send my account details on WhatsApp')
    expect(due('https://evil.example')).not.toContain('evil.example')
    const sent = with_(
      { refund: { status: 'sent', amountText: '₦81,000', whatsAppUrl: null } },
      'cancelled',
    )
    expect(renderManage(sent)).toContain('The hotel has refunded ₦81,000.')
  })
})
