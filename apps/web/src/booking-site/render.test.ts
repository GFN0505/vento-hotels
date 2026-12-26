// The booking site's pages, drawn without a browser: the calendar's picking rules, what each room
// says and does next, the two ways to book, and a booking's page in every state.
import type {
  SiteBooking,
  SiteCalendar,
  SiteHotel,
  SitePay,
  SitePlan,
  SiteReserve,
  SiteRooms,
  SiteRoomType,
  SiteTransfer,
} from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { cancelQuestion, liveTransfer, renderBooking, renderTransfer } from './booking'
import {
  canPick,
  type Day,
  type Lookup,
  pick,
  renderCalendar,
  type Stay,
  shortBy,
} from './calendar'
import {
  offered,
  payFor,
  problems,
  renderOptions,
  renderTwin,
  splitName,
  submitLabel,
} from './details'
import { addMonths, partyWords, rangeWords, renderNotOpen } from './html'
import { actionOf, cheapestText, mealsIn, planOf, type RoomsView, renderRooms } from './rooms'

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
  ifSent: { kept: '0.00', keptText: null, backText: '₦81,000.00' },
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
      coverPhoto: null,
    },
    arrival: '2026-12-20',
    departure: '2026-12-23',
    nights: 3,
    rooms: 1,
    adults: 2,
    children: 0,
    roomTypeName: 'Deluxe King',
    roomPhoto: null,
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
    freeHold: null,
    refund: null,
    cancelCharge: null,
  }) as SiteBooking

const held = (patch: Partial<SiteTransfer> = {}, status = 'confirmed') => ({
  ...booking(null, status),
  transfer: transfer(patch),
})

const today = '2026-12-19'
const page = (b: SiteBooking, options = {}) => renderBooking(b, { today, ...options })
const transferPage = (b: ReturnType<typeof held>) => renderTransfer(b, b.transfer, { today })
const with_ = (patch: Partial<SiteBooking>, status = 'confirmed') =>
  ({ ...booking(null, status), ...patch }) as SiteBooking

const night = (date: string, patch: Partial<Day> = {}): Day => ({
  date,
  open: true,
  noArrival: false,
  priceText: '₦120,000',
  shortText: '120k',
  lowest: false,
  minStay: 1,
  ...patch,
})
// 1–20 January: the 10th is full, no stay starts on the 5th, from the 15th it's two nights.
const look: Lookup = (date) => {
  if (date < '2027-01-01' || date > '2027-01-20') return null
  if (date === '2027-01-10') return night(date, { open: false, priceText: null, shortText: null })
  if (date === '2027-01-05') return night(date, { noArrival: true })
  return night(date, date >= '2027-01-15' ? { minStay: 2 } : {})
}
const none = { arrival: null, departure: null, side: 'in' as const }

describe('the calendar', () => {
  it('picks the arrival, then the leaving day', () => {
    const first = pick(none, '2027-01-06', look)
    expect(first).toEqual({ arrival: '2027-01-06', departure: null, side: 'out' })
    expect(pick(first, '2027-01-08', look)).toEqual({
      arrival: '2027-01-06',
      departure: '2027-01-08',
      side: 'in',
    })
  })

  it('lets a guest leave on a full day, never arrive on it or stay through it', () => {
    const first = pick(none, '2027-01-08', look)
    expect(canPick(none, '2027-01-10', look)).toBe(false)
    expect(canPick(first, '2027-01-10', look)).toBe(true)
    expect(pick(first, '2027-01-10', look).departure).toBe('2027-01-10')
    // Past the full night: a new arrival instead.
    expect(pick(first, '2027-01-12', look)).toEqual({
      arrival: '2027-01-12',
      departure: null,
      side: 'out',
    })
  })

  it("won't start on a day with no arrivals, but goes through it and leaves on it", () => {
    expect(canPick(none, '2027-01-05', look)).toBe(false)
    expect(pick(pick(none, '2027-01-04', look), '2027-01-05', look).departure).toBe('2027-01-05')
  })

  it('says how many nights are needed, with the way out', () => {
    const dates = { arrival: '2027-01-15', departure: '2027-01-16', side: 'in' as const }
    expect(shortBy(dates, look)).toBe(2)
    const stay: Stay = { ...dates, adults: 2, children: 0, rooms: 1 }
    const html = renderCalendar({
      dates,
      stay,
      month: '2027-01',
      first: '2027-01-01',
      last: '2027-12-31',
      look,
      guestsOpen: false,
      loading: false,
      error: '<b>',
      fromText: '₦120,000',
      showsPrices: true,
      hasLowest: false,
      tooMany: false,
    })
    expect(html).toContain('at least 2 nights')
    expect(html).toContain('data-nights="2">Make it 2 nights')
    expect(html).toMatch(/data-act="rooms"[^>]* disabled/)
    expect(html).toContain('>Sun 10 Jan, full</span>')
    expect(html).toContain('&lt;b&gt;')
    expect(html).not.toContain('Green')
  })

  it('says no room takes the party, rather than calling every night full', () => {
    const html = renderCalendar({
      dates: none,
      stay: { arrival: null, departure: null, adults: 6, children: 0, rooms: 1 },
      month: '2027-01',
      first: '2027-01-01',
      last: '2027-12-31',
      look: (date) => night(date, { open: false, priceText: null, shortText: null }),
      guestsOpen: false,
      loading: false,
      error: '',
      fromText: null,
      showsPrices: false,
      hasLowest: false,
      tooMany: true,
    })
    expect(html).toContain('No room takes 6 adults.')
    expect(html).not.toMatch(/full/i)
  })

  it('opens the first month on the week of the first arrival', () => {
    const html = renderCalendar({
      dates: none,
      stay: { arrival: null, departure: null, adults: 2, children: 0, rooms: 1 },
      month: '2026-12',
      first: '2026-12-25',
      last: '2027-12-25',
      look: () => null,
      guestsOpen: false,
      loading: false,
      error: '',
      fromText: null,
      showsPrices: false,
      hasLowest: false,
      tooMany: false,
    })
    expect(html).not.toContain('data-k="2026-12-20"')
    expect(html).toContain('data-k="2026-12-21"')
  })

  it('writes dates and guests as people say them', () => {
    expect(rangeWords('2026-12-15', '2026-12-18')).toBe('15–18 Dec 2026')
    expect(rangeWords('2026-12-30', '2027-01-02')).toBe('30 Dec – 2 Jan 2027')
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(partyWords({ adults: 2, children: 1, rooms: 1 })).toBe('2 adults, 1 child')
    expect(partyWords({ adults: 1, children: 0, rooms: 2 })).toBe('2 rooms · 1 adult in each')
  })
})

const plan = (id: string, total: string, patch: Partial<SitePlan> = {}) =>
  ({
    ratePlanId: id,
    name: 'Best available',
    meals: null,
    cancellation: 'x',
    nonRefundable: false,
    blocked: null,
    needsNights: null,
    nightText: null,
    byRooms: [1, 2].map((rooms) => ({
      rooms,
      total,
      totalText: `₦${total}`,
      pay: byTransfer,
    })),
    ...patch,
  }) as SitePlan
const room = (id: string, plans: SitePlan[], patch: Partial<SiteRoomType> = {}) =>
  ({
    roomTypeId: id,
    name: `Room <${id}>`,
    description: '',
    photos: [],
    sleeps: 'Sleeps 2',
    left: 5,
    unavailable: null,
    plans,
    ...patch,
  }) as SiteRoomType
const view = (roomTypes: SiteRoomType[], patch: Partial<RoomsView> = {}): RoomsView => ({
  stay: { arrival: '2027-01-06', departure: '2027-01-08', adults: 2, children: 0, rooms: 1 },
  types: [] as SiteCalendar['roomTypes'],
  rooms: { nights: 2, roomTypes } as SiteRooms,
  loading: false,
  meal: '',
  plans: {},
  shots: {},
  notice: '',
  ...patch,
})

describe('the rooms', () => {
  const breakfast = 'Breakfast included'

  it('puts breakfast behind one tick, and the price follows it', () => {
    const type = room('a', [plan('bar', '100'), plan('bb', '120', { meals: breakfast })])
    const rooms = view([type])
    expect(mealsIn(rooms.rooms as SiteRooms)).toEqual(['', breakfast])
    expect(renderRooms(rooms)).toContain('Add breakfast')
    expect(planOf(type, '')?.ratePlanId).toBe('bar')
    expect(planOf(type, breakfast)?.ratePlanId).toBe('bb')
    expect(cheapestText(view([type], { meal: breakfast }))).toBe('₦120')
  })

  it('shows the rate that can be cancelled first, and lists the others', () => {
    const type = room('a', [
      plan('nrf', '80', { name: 'Non-refundable', nonRefundable: true }),
      plan('bar', '100'),
    ])
    expect(planOf(type, '')?.ratePlanId).toBe('bar')
    expect(planOf(type, '', 'nrf')?.ratePlanId).toBe('nrf')
    expect(renderRooms(view([type]))).toContain('value="nrf"')
  })

  it('always gives the next useful thing to do', () => {
    const act = (type: SiteRoomType, patch = {}) => {
      const shown = view([type], patch)
      return actionOf(type, planOf(type, ''), shown)
    }
    expect(act(room('a', [plan('p', '100')])).label).toBe('Choose')
    expect(act(room('a', [], { unavailable: 'sold_out' })).label).toBe('Other dates')
    expect(act(room('a', [], { unavailable: 'too_many_guests' })).label).toBe('Change guests')
    expect(
      act(room('a', [plan('p', '100', { blocked: 'Minimum 3 nights', needsNights: 3 })])).label,
    ).toBe('Make it 3 nights')
    const two = { stay: { ...view([]).stay, rooms: 2 } }
    expect(act(room('a', [plan('p', '100')], { left: 1 }), two).label).toBe('Make it 1 room')
  })

  it('turns through several photos, says few are left, and escapes names', () => {
    const type = room('a', [plan('p', '100')], { photos: ['/1.jpg', '/2.jpg'], left: 2 })
    const html = renderRooms(view([type], { shots: { a: 1 } }))
    expect(html).toContain('src="/2.jpg"')
    expect(html).toContain('2 of 2')
    expect(html).toContain('Only 2 left')
    expect(html).toContain('Room &lt;a&gt;')
  })
})

describe('the details', () => {
  const reserve = (patch: Partial<SiteReserve> = {}): SiteReserve => ({
    free: { heldUntilText: '18:00, Sun 20 Dec', words: 'Nothing to pay now.' },
    guarantee: {
      words: 'Held all night.',
      refundUntilText: '14:00, Fri 18 Dec',
      requiredText: null,
    },
    ...patch,
  })
  const price = { totalText: '₦270,000', pay: byTransfer }

  it('offers both ways, with what is paid when', () => {
    expect(offered(reserve(), plan('p', '1'))).toEqual(['free', 'guarantee'])
    const html = renderOptions(reserve(), plan('p', '1'), 'free', price)
    expect(html).toMatch(/value="free"[^>]* checked/)
    expect(html).toContain('Pay nothing now')
    expect(html).toContain('18:00, Sun 20 Dec')
    expect(html).toContain('₦81,000.00 now')
    expect(html).toContain('Until 14:00, Fri 18 Dec')
    expect(html).toContain('Pay the other ₦189,000.00')
    expect(payFor(byTransfer, 'free')).toBeNull()
    expect(submitLabel(null)).toBe('Reserve my room')
    expect(submitLabel(byTransfer)).toBe('Continue to transfer')
  })

  it('asks only for the guarantee on busy dates, and says why', () => {
    const busy = reserve({
      free: null,
      guarantee: { words: '', refundUntilText: null, requiredText: 'The hotel is <busy>.' },
    })
    expect(offered(busy, plan('p', '1'))).toEqual(['guarantee'])
    const html = renderOptions(busy, plan('p', '1'), 'guarantee', price)
    expect(html).not.toContain('Reserve free')
    expect(html).toContain('The hotel is &lt;busy&gt;.')
    // Too close to arrival to get it back: no promise of a refund.
    expect(html).not.toContain('get all of it back')
    expect(html).toContain('This payment is kept')
  })

  it("shows Paystack's fee, and says what a non-refundable plan means", () => {
    const html = renderOptions(reserve(), plan('p', '1', { nonRefundable: true }), 'guarantee', {
      ...price,
      pay: { ...pay, kind: 'full', later: '0.00' },
    })
    expect(html).toContain('Paystack fee ₦1,315.00.')
    expect(html).toContain('Nothing is refunded')
    expect(html).toContain('Nothing left to pay')
    expect(submitLabel(pay)).toBe('Pay ₦82,315.00')
  })

  it('asks for a first and last name and a real number, and keeps every part of a name', () => {
    expect(problems({ name: 'Ada', phone: '0803', email: 'x' })).toEqual({
      name: 'Enter your first name and your last name.',
      phone: expect.stringContaining("isn't valid"),
      email: expect.stringContaining("isn't valid"),
    })
    expect(problems({ name: 'Ada Okafor', phone: '0803 456 7890', email: '' })).toEqual({})
    expect(splitName('  Ada Ngozi  Okafor ')).toEqual({
      firstName: 'Ada',
      lastName: 'Ngozi Okafor',
    })
  })
})

describe('a booking', () => {
  it('holds an unpaid booking with Try again, and the demo checkout on demo servers', () => {
    const html = page(booking({ demo: true }))
    expect(html).toContain('Pay ₦82,315.00 by 14:32 to keep this booking.')
    expect(html).toContain('data-act="pay-again"')
    expect(html).toContain('Demo Paystack')
    expect(html).not.toContain('data-act="cancel"')
  })

  it('says what was paid and what is due at check-in', () => {
    const html = page(booking({ status: 'paid', paidText: '₦81,000.00' }))
    expect(html).toContain('booked, Ada')
    expect(html).toContain('We have your ₦81,000.00. Your room is held all night')
    expect(html).toContain('<dd>₦189,000.00</dd>')
  })

  it('offers new dates after a release, and says a late payment is refunded or rebooked', () => {
    const late = page(booking({ status: 'released', paidText: '₦81,000.00' }, 'cancelled'))
    expect(late).toContain('contact you to refund or rebook')
    const html = page(booking({ status: 'released' }, 'cancelled'))
    expect(html).toContain('Booking released')
    expect(html).toContain('href="/book/kora-victoria-island">Choose new dates')
  })

  it('welcomes the guest on the day, and asks when a late one will arrive', () => {
    const hold = {
      status: 'holding' as const,
      untilText: '18:00 today',
      lateChoices: ['20:00', '21:00'],
      bookAgain: null,
    }
    const html = renderBooking(with_({ freeHold: hold }), { today: '2026-12-20' })
    expect(html).toContain('See you today, Ada')
    expect(html).toContain('We hold your room until 18:00 today.')
    expect(html).toContain('data-time="21:00"')
    expect(page(with_({ freeHold: { ...hold, lateChoices: [] } }))).not.toContain('still coming')
  })

  it('says a room was released at the cut-off', () => {
    const html = page(
      with_(
        {
          freeHold: {
            status: 'released',
            untilText: '18:00',
            lateChoices: [],
            bookAgain: '/book/vi',
          },
        },
        'cancelled',
      ),
    )
    expect(html).toContain('Room released')
    expect(html).toContain('Nothing to pay.')
    expect(html).toContain('href="/book/vi"')
  })

  it('says what cancelling costs before it happens', () => {
    const late = with_({
      cancelCharge: { amount: '81000.00', amountText: '₦81,000', refundText: '₦20,000' },
    } as Partial<SiteBooking>)
    expect(page(late, { asking: true })).toContain('The hotel keeps ₦81,000 and refunds ₦20,000.')
    expect(cancelQuestion(with_({}))).toContain('It costs nothing.')
    expect(cancelQuestion(held({ status: 'confirmed' }))).toContain('You get your ₦81,000.00 back.')
  })

  it("never tells a guest who said they'd paid that there's no money to get back", () => {
    const said = { saidPaidAt: '2026-12-08T14:00:00.000Z' }
    expect(cancelQuestion(held(said))).toContain(
      'If you already sent ₦81,000.00, you get it all back. Message the hotel',
    )
    expect(page(held({ ...said, status: 'ended' }, 'cancelled'))).toContain('you get it all back')
  })

  it('repeats what is kept, on the question and on the cancelled page (B10)', () => {
    const said = { saidPaidAt: '2026-12-08T14:00:00.000Z' }
    const all = { ifSent: { kept: '81000.00', keptText: '₦81,000.00', backText: null } }
    const some = { ifSent: { kept: '81000.00', keptText: '₦81,000.00', backText: '₦189,000.00' } }
    const kept = 'the hotel keeps it, as agreed when you booked.'
    expect(cancelQuestion(held({ ...said, ...all }))).toContain(kept)
    expect(page(held({ ...said, ...all, status: 'ended' }, 'cancelled'))).toContain(kept)
    expect(cancelQuestion(held({ ...said, ...some }))).toContain(
      'the hotel keeps ₦81,000.00 and sends you ₦189,000.00 back',
    )
    // Not pressed "I've paid": it costs nothing unless the money is on its way.
    expect(cancelQuestion(held(all))).toMatch(/^Cancelling costs nothing if you haven't sent/)
  })

  it('says a no-show is over, with what is owed back', () => {
    const html = page(
      with_(
        { canCancel: false, refund: { status: 'due', amountText: '₦81,000', whatsAppUrl: null } },
        'no_show',
      ),
    )
    expect(html).toContain('We missed you')
    expect(html).toContain('₦81,000 back')
    expect(html).not.toContain('data-act="cancel"')
  })

  it("asks for the guest's account while a refund is due, and never links elsewhere", () => {
    const due = (whatsAppUrl: string) =>
      page(with_({ refund: { status: 'due', amountText: '₦81,000', whatsAppUrl } }, 'cancelled'))
    expect(due('https://wa.me/234?text=x')).toContain('Open WhatsApp')
    expect(due('https://evil.example')).not.toContain('evil.example')
    const sent = with_(
      { refund: { status: 'sent', amountText: '₦81,000', whatsAppUrl: null } },
      'cancelled',
    )
    expect(page(sent)).toContain('The hotel has refunded ₦81,000.')
  })
})

describe('pay by transfer', () => {
  it("shows the hotel's account, the description to use and I've paid while awaiting", () => {
    const html = transferPage(held())
    expect(html).toContain('Transfer ₦81,000.00 to keep your room')
    expect(html).toContain('Send it by 16:30.')
    expect(html).toContain('data-copy="0123454471"')
    // The bank app takes the number, not the ₦ words.
    expect(html).toContain('data-copy="81000.00"')
    expect(html).toContain('data-copy="VI-2612-0001"')
    expect(html).toContain("I've paid")
    expect(html).toContain('data-act="cancel"')
  })

  it("says the hotel is checking once they've said they paid, and never links elsewhere", () => {
    const said = { saidPaidAt: '2026-12-08T14:00:00.000Z' }
    const html = transferPage(held(said))
    expect(html).toContain('The hotel is checking for your transfer')
    // B11: how long it holds, and what happens then.
    expect(html).toContain('We hold your room until 16:30 while they check.')
    expect(html).toContain('the room goes back on sale')
    expect(html).toContain('Send your receipt on WhatsApp')
    expect(html).not.toContain("I've paid")
    expect(transferPage(held({ ...said, whatsAppUrl: 'https://evil.example' }))).not.toContain(
      'evil.example',
    )
  })

  it('says booked and what is left to pay once the hotel confirms', () => {
    const b = held({ status: 'confirmed' })
    expect(liveTransfer(b)).toBeNull()
    expect(page(b)).toContain('booked, Ada')
    expect(page(b)).toContain('We have your ₦81,000.00.')
    expect(page(b)).toContain('<dd>₦189,000.00</dd>')
  })

  it('offers new dates and the hotel after a release, without the account', () => {
    const html = transferPage(held({ status: 'released' }, 'cancelled'))
    expect(html).toContain('Booking released')
    expect(html).toContain('href="/book/kora-victoria-island"')
    expect(html).toContain('Paid already?')
    expect(html).not.toContain('0123454471')
  })

  it('escapes what the server sends', () => {
    const html = transferPage(
      held({ account: { bankName: '<b>Bank</b>', accountNumber: '1', accountName: 'A & B' } }),
    )
    expect(html).toContain('&lt;b&gt;Bank&lt;/b&gt;')
    expect(html).toContain('A &amp; B')
  })
})

describe('while new prices load', () => {
  it("can't choose a room at the last stay's price", () => {
    const types = [{ ...room('a', []), fromText: '₦100' }] as unknown as SiteCalendar['roomTypes']
    const html = renderRooms(view([], { rooms: null, types, loading: true }))
    expect(html).toContain('Checking…')
    expect(html).toMatch(/data-act="" disabled/)
  })
})

describe('a site that is on before the hotel can price a night', () => {
  const hotel: SiteHotel = {
    name: 'Liora <Terrace>',
    address: null,
    phone: '+234 803 456 7890',
    whatsapp: '+234 803 456 7890',
    checkInTime: '14:00',
    checkOutTime: '12:00',
    cancellationText: '',
    coverPhoto: null,
    firstArrival: '2026-12-26',
    lastArrival: '2027-12-26',
    open: false,
  }
  it('gives the phone and WhatsApp', () => {
    const html = renderNotOpen(hotel)
    expect(html).toContain("Online booking isn't open yet")
    expect(html).toContain('Liora &lt;Terrace&gt;')
    expect(html).toContain('href="tel:+2348034567890"')
    expect(html).toContain('https://wa.me/2348034567890')
  })
  it('says to check back when there is neither', () => {
    const html = renderNotOpen({ ...hotel, phone: null, whatsapp: null })
    expect(html).toContain('Check back soon.')
    expect(html).not.toContain('href=')
  })
})

describe('already booked for these nights', () => {
  it('opens the booking this browser made, or books another room', () => {
    const html = renderTwin({
      message: 'You already have booking LT-1.',
      booking: { number: 'LT-1', manageToken: 'abcdefghijklmnop' },
    })
    expect(html).toContain('href="/book/manage/abcdefghijklmnop"')
    expect(html).toContain('Book another room')
  })
  it("has no link when it isn't this browser's booking", () => {
    const html = renderTwin({ message: 'There is <already> a booking.' })
    expect(html).toContain('&lt;already&gt;')
    expect(html).not.toContain('href=')
  })
})
