import { describe, expect, it } from 'vitest'
import { chatBookingMessage } from './chat-booking.ts'
import { CHAT_SAFETY_LINE } from './inbox.ts'

const base = {
  hotelName: 'Kora Victoria Island',
  firstName: 'Ada',
  number: 'VI-2612-0041',
  stays: [
    {
      roomType: 'Deluxe King',
      arrival: '2026-12-20',
      departure: '2026-12-22',
      adults: 2,
      children: 1,
    },
  ],
  total: '300000.00',
  link: null,
  transfer: null,
}

describe('chatBookingMessage', () => {
  it('summarises the stay with the all-in total and always ends with the safety line', () => {
    const text = chatBookingMessage(base)
    expect(text).toContain('Your booking at Kora Victoria Island is confirmed, Ada.')
    expect(text).toContain(
      'Deluxe King · 20 Dec 2026 to 22 Dec 2026 · 2 nights · 2 adults, 1 child',
    )
    expect(text).toContain('Total ₦300,000 (taxes included)')
    expect(text.endsWith(CHAT_SAFETY_LINE)).toBe(true)
  })

  it('adds the link with the guest’s Paystack fee, and the transfer with the booking as reference', () => {
    const text = chatBookingMessage({
      ...base,
      link: {
        kind: 'deposit',
        url: 'https://checkout.paystack.com/abc',
        applied: '150000.00',
        gross: '152000.00',
        guestFee: '2000.00',
      },
      transfer: {
        bankName: 'Zenith Bank',
        accountNumber: '0123454471',
        accountName: 'Kora Hospitality Ltd',
      },
    })
    expect(text).toContain('Pay the ₦150,000 deposit here: https://checkout.paystack.com/abc')
    expect(text).toContain('(₦152,000 with the ₦2,000 Paystack fee)')
    expect(text).toContain(
      'Or transfer ₦150,000 to Zenith Bank 0123454471 (Kora Hospitality Ltd). Use VI-2612-0041 as the reference.',
    )
  })

  it('leaves the fee out when the hotel pays it, and lists at most four rooms', () => {
    const stay = base.stays[0] as (typeof base.stays)[number]
    const text = chatBookingMessage({
      ...base,
      stays: Array.from({ length: 6 }, () => stay),
      link: {
        kind: 'full',
        url: 'https://x.test',
        applied: '300000.00',
        gross: '300000.00',
        guestFee: '0.00',
      },
    })
    expect(text).toContain('Pay the ₦300,000 total here: https://x.test')
    expect(text).not.toContain('Paystack fee')
    expect(text).toContain('and 2 more rooms')
  })
})
