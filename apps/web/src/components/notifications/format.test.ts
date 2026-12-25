import { NOTIFICATION_KINDS, type NotificationSubject } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { alertTable, dotFor, whenLine, wordsFor } from './format'

const ROOM_404 = '0193a6f0-0000-7000-8000-000000000404'

const SUBJECTS: Record<(typeof NOTIFICATION_KINDS)[number], NotificationSubject> = {
  night_audit_finished: { kind: 'night_audit_finished', businessDate: '2026-11-25' },
  night_audit_stopped: {
    kind: 'night_audit_stopped',
    businessDate: '2026-11-25',
    reason: 'failed',
  },
  room_sent_back: {
    kind: 'room_sent_back',
    roomId: ROOM_404,
    roomNumber: '404',
    byName: 'Grace Akpan',
    note: 'Hair in shower drain. Bath mat missing.',
  },
  work_order_reported: {
    kind: 'work_order_reported',
    workOrderId: '0193a6f0-0000-7000-8000-000000000013',
    number: 'WO-0013',
    where: '503',
    title: 'Not cooling',
    urgent: true,
    byName: 'Blessing Udo',
  },
  room_discrepancy_found: {
    kind: 'room_discrepancy_found',
    discrepancyId: '0193a6f0-0000-7000-8000-000000000406',
    roomNumber: '406',
    discrepancy: 'skipper',
    time: '10:00',
    checkedByName: 'Blessing Udo',
  },
  room_check_late: { kind: 'room_check_late', date: '2026-11-25', time: '10:00', floor: 4 },
  exception_asked: {
    kind: 'exception_asked',
    exceptionId: '0193a6f0-0000-7000-8000-000000000304',
    reportDate: '2026-11-25',
    about: 'Room 304 · Quick turn',
    byName: 'Adaeze Okafor',
    note: "Tunde, please confirm the 304 guest's ID matches the registration card. Thanks.",
  },
  site_booking_received: {
    kind: 'site_booking_received',
    reservationId: '0193a6f0-0000-7000-8000-000000000401',
    number: 'VI-2612-0071',
    guestName: 'Ada Okafor',
    arrival: '2026-12-02',
    nights: 2,
  },
  site_payment_received: {
    kind: 'site_payment_received',
    reservationId: '0193a6f0-0000-7000-8000-000000000401',
    number: 'VI-2612-0071',
    guestName: 'Ada Okafor',
    amount: '81000.00',
  },
  site_refund_due: {
    kind: 'site_refund_due',
    reservationId: '0193a6f0-0000-7000-8000-000000000402',
    number: 'VI-2612-0072',
    guestName: 'Ada Okafor',
    amount: '81000.00',
    why: 'released',
  },
  channels_failing: {
    kind: 'channels_failing',
    failedAt: '2026-12-08T13:32:00.000Z',
    message: 'Channex isn’t answering',
  },
  channel_booking_received: {
    kind: 'channel_booking_received',
    reservationId: '01930000-0000-7000-8000-000000000001',
    number: 'KVI-1042',
    channelName: 'Booking.com',
    guestName: 'Ada Okafor',
    arrival: '2026-12-12',
    departure: '2026-12-14',
  },
  channel_overbooked: {
    kind: 'channel_overbooked',
    reservationId: '01930000-0000-7000-8000-000000000002',
    number: 'KVI-1043',
    channelName: 'Booking.com',
    reference: '4705123456',
    roomTypeName: 'Executive King',
    guestName: 'Ada Okafor',
    guestPhone: '+2348030001111',
    arrival: '2026-12-12',
    departure: '2026-12-14',
  },
  transfer_said_paid: {
    kind: 'transfer_said_paid',
    reservationId: '01930000-0000-7000-8000-000000000004',
    holdId: '01930000-0000-7000-8000-000000000005',
    number: 'ABJ-2612-0007',
    guestName: 'Emeka Nwosu',
    amount: '96000.00',
  },
  blacklisted_guest_booked: {
    kind: 'blacklisted_guest_booked',
    reservationId: '01930000-0000-7000-8000-000000000004',
    number: 'KVI-1044',
    guestName: 'Samuel Ogbu',
    arrival: '2026-12-12',
    departure: '2026-12-14',
    reason: 'Left without paying',
  },
  channel_booking_needs_look: {
    kind: 'channel_booking_needs_look',
    eventId: '01930000-0000-7000-8000-000000000003',
    channelName: 'Expedia',
    reference: 'EXP-88812',
    message: 'Room type or rate not mapped in Vento.',
  },
  assistant_cap_reached: { kind: 'assistant_cap_reached', businessDate: '2026-12-13', cap: 300 },
}

describe('notification words', () => {
  it('says what a channel oversold and who to call', () => {
    expect(wordsFor(SUBJECTS.channel_overbooked, 'Kora Victoria Island')).toEqual({
      title: 'Booking.com sold an Executive King you no longer have',
      detail:
        '12 Dec–14 Dec · Ada Okafor · call +2348030001111 · Booking.com reference 4705123456 · Kora Victoria Island',
      link: { to: '/reservations', search: { q: 'KVI-1043' }, label: 'Open reservation' },
    })
    expect(wordsFor(SUBJECTS.channel_booking_needs_look, 'Kora Ikeja').link).toEqual({
      to: '/rates/channels',
      search: { tab: 'incoming' },
      label: 'Open Incoming',
    })
  })

  it('has words, a link and a dot for every kind', () => {
    for (const kind of NOTIFICATION_KINDS) {
      const words = wordsFor(SUBJECTS[kind], 'Kora Victoria Island')
      expect(words.title).not.toBe('')
      expect(words.link.label).not.toBe('')
      expect(dotFor(SUBJECTS[kind])).toMatch(/^bg-/)
    }
  })

  it('reads as the spec writes it', () => {
    expect(wordsFor(SUBJECTS.night_audit_finished, 'Kora Victoria Island')).toEqual({
      title: 'Night audit finished',
      detail: 'Business date 25 Nov · Kora Victoria Island',
      link: { to: '/night-audit', label: 'Open night audit' },
    })
    expect(wordsFor(SUBJECTS.night_audit_stopped, 'Kora Abuja').title).toBe(
      'Night audit for 25 Nov stopped',
    )
    expect(
      wordsFor(
        { kind: 'night_audit_stopped', businessDate: '2026-11-25', reason: 'not_balanced' },
        'Kora Abuja',
      ).detail,
    ).toBe("The day's figures didn't balance · Kora Abuja")
    expect(wordsFor(SUBJECTS.room_sent_back, 'Kora Victoria Island')).toMatchObject({
      title: 'Room 404 sent back by Grace Akpan',
      detail: 'Hair in shower drain. Bath mat missing.',
      link: { to: '/my-rooms', search: { room: ROOM_404 } },
    })
    expect(wordsFor(SUBJECTS.work_order_reported, 'Kora Victoria Island')).toEqual({
      title: 'Urgent · 503 · Not cooling',
      detail: 'WO-0013 · reported by Blessing Udo · Kora Victoria Island',
      link: { to: '/maintenance', label: 'Open work orders' },
    })
    expect(wordsFor(SUBJECTS.room_discrepancy_found, 'Kora Victoria Island')).toEqual({
      title: 'Room 406 · shown vacant, found used at 10:00',
      detail: 'Checked by Blessing Udo · Kora Victoria Island',
      link: { to: '/leakage', label: 'Resolve on Leakage' },
    })
    expect(wordsFor(SUBJECTS.room_check_late, 'Kora Victoria Island').title).toBe(
      '10:00 room check not done · floor 4',
    )
    expect(
      wordsFor(
        { ...SUBJECTS.work_order_reported, where: null, urgent: false } as NotificationSubject,
        'Kora Ikeja',
      ).title,
    ).toBe('Not cooling')
    expect(wordsFor(SUBJECTS.exception_asked, 'Kora Victoria Island')).toEqual({
      title: 'Adaeze Okafor asked about Room 304 · Quick turn',
      detail: "Tunde, please confirm the 304 guest's ID matches the registration card. Thanks.",
      link: {
        to: '/leakage',
        search: { date: '2026-11-25', exception: '0193a6f0-0000-7000-8000-000000000304' },
        label: 'Open the exception',
      },
    })
  })

  it('says the time today and the date before, in Lagos', () => {
    const now = new Date('2026-11-25T10:00:00Z')
    expect(whenLine('2026-11-25T09:05:00Z', now)).toBe('10:05')
    // 00:12 on 25 Nov in Lagos is still today there.
    expect(whenLine('2026-11-24T23:12:00Z', now)).toBe('00:12')
    expect(whenLine('2026-11-23T17:20:00Z', now)).toBe('23 Nov 18:20')
  })

  it('lists approvals and every alert in the table', () => {
    const table = alertTable()
    expect(table[0]).toEqual({
      label: 'Approval waiting for you',
      who: 'The approver named on the request',
    })
    expect(table).toContainEqual({ label: 'Night audit finished', who: 'GM and owner' })
    expect(table).toContainEqual({ label: 'Paid on the site', who: 'Front desk and GM' })
    expect(table).toHaveLength(NOTIFICATION_KINDS.length + 1)
  })
})
