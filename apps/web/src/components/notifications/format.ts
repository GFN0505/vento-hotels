// Words and links for notifications (spec: stage-2-notifications.md). One entry per kind, so a new
// kind adds its copy here and nothing else in the web app. Pure, so it is tested without a browser.
import {
  calendarDateIn,
  clockAt,
  formatNaira,
  formatRateDate,
  NOTIFICATION_RULES,
  type NotificationSubject,
} from '@vento/shared'

// Where the alert's link goes; the bell and the page add the hotel so the switch follows it.
export type NotificationLink =
  | { to: '/night-audit'; label: string }
  | { to: '/my-rooms'; search: { room: string }; label: string }
  | { to: '/maintenance'; label: string }
  | { to: '/leakage'; label: string }
  | { to: '/housekeeping'; label: string }
  | { to: '/leakage'; search: { date: string; exception: string }; label: string }
  | { to: '/reservations'; search: { q: string }; label: string }
  | { to: '/rates/channels'; search: { tab: 'log' | 'incoming' }; label: string }
  | { to: '/rates/assistant'; label: string }
  | { to: '/transfers'; label: string }

export type NotificationWords = { title: string; detail: string; link: NotificationLink }

const stayDates = (arrival: string, departure: string) =>
  `${formatRateDate(arrival, false)}–${formatRateDate(departure, false)}`
const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a')

export function wordsFor(subject: NotificationSubject, hotelName: string): NotificationWords {
  switch (subject.kind) {
    case 'night_audit_finished':
      return {
        title: 'Night audit finished',
        detail: `Business date ${formatRateDate(subject.businessDate, false)} · ${hotelName}`,
        link: { to: '/night-audit', label: 'Open night audit' },
      }
    case 'night_audit_stopped':
      return {
        title: `Night audit for ${formatRateDate(subject.businessDate, false)} stopped`,
        detail:
          subject.reason === 'not_balanced'
            ? `The day's figures didn't balance · ${hotelName}`
            : `The run couldn't finish · ${hotelName}`,
        link: { to: '/night-audit', label: 'Resume night audit' },
      }
    case 'room_sent_back':
      return {
        title: `Room ${subject.roomNumber} sent back by ${subject.byName}`,
        detail: subject.note ?? 'Clean it again',
        link: {
          to: '/my-rooms',
          search: { room: subject.roomId },
          label: `Open room ${subject.roomNumber}`,
        },
      }
    case 'work_order_reported':
      return {
        title: `${subject.urgent ? 'Urgent · ' : ''}${subject.where ? `${subject.where} · ` : ''}${subject.title}`,
        detail: `${subject.number} · reported by ${subject.byName} · ${hotelName}`,
        link: { to: '/maintenance', label: 'Open work orders' },
      }
    case 'room_discrepancy_found':
      return {
        title: `Room ${subject.roomNumber} · ${subject.discrepancy === 'skipper' ? 'shown vacant, found used' : 'shown occupied, found empty'} at ${subject.time}`,
        detail: `Checked by ${subject.checkedByName} · ${hotelName}`,
        link: { to: '/leakage', label: 'Resolve on Leakage' },
      }
    case 'room_check_late':
      return {
        title: `${subject.time} room check not done · floor ${subject.floor}`,
        detail: hotelName,
        link: { to: '/housekeeping', label: 'Open housekeeping' },
      }
    case 'exception_asked':
      return {
        title: `${subject.byName} asked about ${subject.about}`,
        detail: subject.note,
        link: {
          to: '/leakage',
          search: { date: subject.reportDate, exception: subject.exceptionId },
          label: 'Open the exception',
        },
      }
    case 'site_booking_received':
      return {
        title: `New booking on the site · ${subject.guestName}`,
        detail: `${subject.nights} ${subject.nights === 1 ? 'night' : 'nights'} from ${formatRateDate(subject.arrival, false)} · ${subject.number} · ${hotelName}`,
        link: { to: '/reservations', search: { q: subject.number }, label: 'Open the booking' },
      }
    case 'site_payment_received':
      return {
        title: `Paid on the site · ${formatNaira(subject.amount)} · ${subject.guestName}`,
        detail: `${subject.number} · ${hotelName}`,
        link: { to: '/reservations', search: { q: subject.number }, label: 'Open the booking' },
      }
    case 'site_refund_due':
      return {
        title:
          subject.why === 'released'
            ? `Paid after the booking was released · ${formatNaira(subject.amount)} · ${subject.guestName}`
            : `Refund ${formatNaira(subject.amount)} to ${subject.guestName} · ${subject.why === 'no_show' ? 'no-show' : 'cancelled online'}`,
        detail: `${subject.why === 'released' ? 'Refund or rebook' : 'Refund from the folio'} · ${subject.number} · ${hotelName}`,
        link: { to: '/reservations', search: { q: subject.number }, label: 'Open the booking' },
      }
    case 'channels_failing':
      return {
        title: `Channels aren't updating at ${hotelName}`,
        detail: `Failing since ${whenLine(subject.failedAt)} · ${subject.message}`,
        link: { to: '/rates/channels', search: { tab: 'log' }, label: 'Open sync log' },
      }
    case 'channel_booking_received':
      return {
        title: `New ${subject.channelName} booking`,
        detail: `${subject.guestName} · ${stayDates(subject.arrival, subject.departure)} · ${subject.number} · ${hotelName}`,
        link: { to: '/reservations', search: { q: subject.number }, label: 'Open reservation' },
      }
    case 'transfer_said_paid':
      return {
        title: `Guest says they paid by transfer · ${formatNaira(subject.amount)} · ${subject.guestName}`,
        detail: `Check the bank account before you confirm · ${subject.number} · ${hotelName}`,
        link: { to: '/transfers', label: 'Open transfers to confirm' },
      }
    case 'blacklisted_guest_booked':
      return {
        title: 'Blacklisted guest booked',
        detail: `${subject.guestName} · ${stayDates(subject.arrival, subject.departure)} · ${subject.reason} · ${hotelName}`,
        link: { to: '/reservations', search: { q: subject.number }, label: 'Open reservation' },
      }
    case 'channel_overbooked':
      return {
        title: `${subject.channelName} sold ${article(subject.roomTypeName)} ${subject.roomTypeName} you no longer have`,
        detail: [
          stayDates(subject.arrival, subject.departure),
          subject.guestName,
          subject.guestPhone ? `call ${subject.guestPhone}` : null,
          `${subject.channelName} reference ${subject.reference}`,
          hotelName,
        ]
          .filter(Boolean)
          .join(' · '),
        link: { to: '/reservations', search: { q: subject.number }, label: 'Open reservation' },
      }
    case 'channel_booking_needs_look':
      return {
        title: `A ${subject.channelName ?? 'channel'} booking needs a look`,
        detail: [
          subject.reference ? `Reference ${subject.reference}` : null,
          subject.message,
          hotelName,
        ]
          .filter(Boolean)
          .join(' · '),
        link: { to: '/rates/channels', search: { tab: 'incoming' }, label: 'Open Incoming' },
      }
    case 'assistant_cap_reached':
      return {
        title: 'Assistant reached today’s limit',
        detail: `${subject.cap.toLocaleString('en-GB')} messages on ${formatRateDate(subject.businessDate, false)}. New chats go to your team · ${hotelName}`,
        link: { to: '/rates/assistant', label: 'Open Booking assistant' },
      }
  }
}

// The dot's colour: the kind's tone. Written out in full so Tailwind finds the classes.
const TONE_DOT = { pri: 'bg-pri', em: 'bg-em-dot', am: 'bg-am-dot', ro: 'bg-ro-dot' } as const
export const dotFor = (subject: NotificationSubject) =>
  TONE_DOT[NOTIFICATION_RULES[subject.kind].tone]

// "10:05" today, "3 Dec 18:20" before, in the hotel's time zone (Lagos for every hotel so far).
export function whenLine(iso: string, now = new Date(), timeZone = 'Africa/Lagos'): string {
  const day = calendarDateIn(timeZone, new Date(iso))
  const time = clockAt(iso, timeZone)
  return day === calendarDateIn(timeZone, now) ? time : `${formatRateDate(day, false)} ${time}`
}

// The read-only table on #29: each alert, who gets it, and approvals so it reads complete.
export function alertTable(): { label: string; who: string }[] {
  const roleWords: Record<string, string> = {
    general_manager: 'GM',
    owner: 'owner',
    housekeeping_supervisor: 'housekeeping supervisor',
    front_desk: 'front desk',
    revenue_manager: 'revenue manager',
  }
  const rows = Object.values(NOTIFICATION_RULES).map((rule) => ({
    label: rule.label,
    who:
      'roles' in rule.audience
        ? sentence(rule.audience.roles.map((role) => roleWords[role] ?? role).join(' and '))
        : rule.audience.named,
  }))
  return [{ label: 'Approval waiting for you', who: 'The approver named on the request' }, ...rows]
}

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1)
