// Formatting shared by the invoice and the statement (printing skill): money through formatMoney
// with a true minus, dates as "25 Nov 2026" without Intl month names (they differ between ICU
// versions), times in the hotel's time zone.
import { calendarDateIn, clockAt, formatMoney, formatRateDate } from '@vento/shared'

// "₦125,000.00", "−₦5,000.00".
export const naira = (amount: string): string => formatMoney({ amount, currency: 'NGN' })

// "125,000.00", "−5,000.00": table cells, whose column head carries the ₦.
export const figure = (amount: string): string => naira(amount).replace('₦', '')

export const day = (date: string): string => formatRateDate(date)

// "25 Nov 2026 07:41" in the hotel's time zone.
export function dateTime(at: string | Date, timeZone: string): string {
  const when = typeof at === 'string' ? new Date(at) : at
  return `${formatRateDate(calendarDateIn(timeZone, when))} ${clockAt(when, timeZone)}`
}

// "1 Oct – 25 Nov 2026", "3 – 25 Nov 2026", "20 Dec 2026 – 5 Jan 2027".
export function period(from: string, to: string): string {
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${day(from)} – ${day(to)}`
  if (from.slice(5, 7) !== to.slice(5, 7)) return `${formatRateDate(from, false)} – ${day(to)}`
  return `${Number(from.slice(8))} – ${day(to)}`
}

// "22–25 Nov 2026", "28 Nov–2 Dec 2026".
export function stayRange(from: string, to: string): string {
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${day(from)}–${day(to)}`
  if (from.slice(5, 7) !== to.slice(5, 7)) return `${formatRateDate(from, false)}–${day(to)}`
  return `${Number(from.slice(8))}–${day(to)}`
}

export const nights = (count: number): string => (count === 1 ? '1 night' : `${count} nights`)

// Tax names inside a sentence: "service charge", "VAT", "Lagos consumption tax" (a place keeps its
// capital; only the common words the hotels use are lowered).
const COMMON = new Set(['Service', 'Consumption', 'Tourism', 'Hotel', 'Sales', 'State', 'Levy'])
export function inSentence(name: string): string {
  const first = name.split(' ')[0] ?? ''
  return COMMON.has(first) ? name.charAt(0).toLowerCase() + name.slice(1) : name
}

// "a", "a and b", "a, b and c".
export function listOf(words: readonly string[]): string {
  if (words.length <= 1) return words.join('')
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

// CAC numbers are stored with their prefix ("RC 1184402", "BN 3456789"); older rows may be digits.
export const cacNumber = (value: string): string => (/^[A-Z]/i.test(value) ? value : `RC ${value}`)
