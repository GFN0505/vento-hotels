// The message Vento posts into a chat after a booking made from it (Stage 6, spec:
// docs/specs/stage-6-book-from-chat.md): the confirmation summary, the Paystack link for the
// deposit or the whole stay, the hotel's transfer account when it takes transfers, and always the
// safety line. Never asks for a card or ID number.
import { nightsBetween } from './dates.ts'
import { CHAT_SAFETY_LINE } from './inbox.ts'
import { formatNaira, formatRateDate } from './rates.ts'

export type ChatBookingStay = {
  roomType: string
  arrival: string
  departure: string
  adults: number
  children: number
}

export type ChatBookingMessage = {
  hotelName: string
  firstName: string | null
  number: string
  stays: ChatBookingStay[]
  // The booking's all-in total (taxes included).
  total: string
  link: {
    kind: 'deposit' | 'full'
    url: string
    // What the hotel receives, and what the guest pays with the Paystack fee.
    applied: string
    gross: string
    guestFee: string
  } | null
  transfer: { bankName: string; accountNumber: string; accountName: string } | null
}

const SHOWN_STAYS = 4

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function stayLine(stay: ChatBookingStay): string {
  const nights = nightsBetween(stay.arrival, stay.departure)
  const children =
    stay.children === 0 ? [] : [`${stay.children} ${stay.children === 1 ? 'child' : 'children'}`]
  const people = [plural(stay.adults, 'adult'), ...children].join(', ')
  return `${stay.roomType} · ${formatRateDate(stay.arrival)} to ${formatRateDate(stay.departure)} · ${plural(nights, 'night')} · ${people}`
}

export function chatBookingMessage(m: ChatBookingMessage): string {
  const greeting = m.firstName
    ? `Your booking at ${m.hotelName} is confirmed, ${m.firstName}.`
    : `Your booking at ${m.hotelName} is confirmed.`
  const stays = m.stays.slice(0, SHOWN_STAYS).map(stayLine)
  if (m.stays.length > SHOWN_STAYS) {
    stays.push(`and ${plural(m.stays.length - SHOWN_STAYS, 'more room')}`)
  }
  const parts = [
    greeting,
    [m.number, ...stays, `Total ${formatNaira(m.total)} (taxes included)`].join('\n'),
  ]
  if (m.link) {
    const what =
      m.link.kind === 'full'
        ? `the ${formatNaira(m.link.applied)} total`
        : `the ${formatNaira(m.link.applied)} deposit`
    const fee =
      m.link.guestFee !== '0.00'
        ? `\n(${formatNaira(m.link.gross)} with the ${formatNaira(m.link.guestFee)} Paystack fee)`
        : ''
    parts.push(`Pay ${what} here: ${m.link.url}${fee}`)
  }
  if (m.transfer) {
    const account = `${m.transfer.bankName} ${m.transfer.accountNumber} (${m.transfer.accountName})`
    parts.push(
      m.link
        ? `Or transfer ${formatNaira(m.link.applied)} to ${account}. Use ${m.number} as the reference.`
        : `To pay by transfer: ${account}. Use ${m.number} as the reference.`,
    )
  }
  parts.push(CHAT_SAFETY_LINE)
  return parts.join('\n\n')
}
