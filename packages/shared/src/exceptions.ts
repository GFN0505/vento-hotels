// Quick turns and the follow-up on any exception (spec: docs/specs/stage-2-quick-turns.md): the
// group's threshold, the note limits, and the words the report and the panel use. Facts only, never
// a judgement (ux-writing rule 12).
import { calendarDateIn } from './dates.ts'
import { formatMoney } from './money.ts'
import { formatRateDate } from './rates.ts'

// ⚑ 11: a stay checked out within this many hours of its check-in is a quick turn (per group).
export const QUICK_TURN_HOURS_MIN = 1
export const QUICK_TURN_HOURS_MAX = 12
export const QUICK_TURN_HOURS_DEFAULT = 4

export const EXCEPTION_NOTE_MIN = 2
export const EXCEPTION_NOTE_MAX = 500

export const QUICK_TURN_CAUSES = ['short_stay', 'remade'] as const
export type QuickTurnCause = (typeof QUICK_TURN_CAUSES)[number]

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

// "2 h 50 min", "45 min", "3 h"
export function durationWords(seconds: number): string {
  const minutes = Math.max(0, Math.floor(seconds / 60))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

const clock = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at)

// "24 Nov 16:05" in the hotel's time zone.
export const dayAndClock = (at: Date, timeZone: string) =>
  `${formatRateDate(calendarDateIn(timeZone, at), false)} ${clock(at, timeZone)}`

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "Room 304 checked out 2 h 50 min after check-in. Charged ₦120,000.00 (full night), taxes
// included. No refund." The amount is what the room nights came to with their tax lines (prices
// are all-in by default).
export function shortStayWords(fact: {
  room: string
  seconds: number
  // Gross, tax lines included.
  roomCharges: string
  taxes: string
  nights: number
  refunded: string
}): string {
  const what = fact.nights === 1 ? 'full night' : `${fact.nights} nights`
  const taxes = fact.taxes !== '0.00' ? ', taxes included' : ''
  const refund = fact.refunded !== '0.00' ? `Refunded ${naira(fact.refunded)}.` : 'No refund.'
  return `Room ${fact.room} checked out ${durationWords(fact.seconds)} after check-in. Charged ${naira(fact.roomCharges)} (${what})${taxes}. ${refund}`
}

// "Room 412 cleaned at 10:20 by Blessing Okon. It showed vacant and inspected since 24 Nov 16:05
// (Grace) with no check-out."
export function remadeWords(fact: {
  room: string
  cleanedAt: Date
  cleanedBy: string
  readyStatus: 'clean' | 'inspected'
  readySince: Date
  readyBy: string | null
  timeZone: string
}): string {
  const by = fact.readyBy ? ` (${firstName(fact.readyBy)})` : ''
  return `Room ${fact.room} cleaned at ${clock(fact.cleanedAt, fact.timeZone)} by ${fact.cleanedBy}. It showed vacant and ${fact.readyStatus} since ${dayAndClock(fact.readySince, fact.timeZone)}${by} with no check-out.`
}

export type FollowUpState = 'noted' | 'asked' | 'reviewed'

// "Asked Tunde · 07:01", "Reviewed by Adaeze · 07:20", "Note by Kunle · 08:10"
export function followUpWords(
  f: { state: FollowUpState; name: string; at: string },
  timeZone: string,
): string {
  const at = clock(new Date(f.at), timeZone)
  if (f.state === 'reviewed') return `Reviewed by ${firstName(f.name)} · ${at}`
  if (f.state === 'asked') return `Asked ${firstName(f.name)} · ${at}`
  return `Note by ${firstName(f.name)} · ${at}`
}
