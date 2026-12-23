// Room checks and discrepancies (spec: docs/specs/stage-2-room-checks.md, docs/DOMAIN.md "Room
// discrepancy"): the words, limits and pure rules the API and the web app share. A check is one
// floor at one check time on one calendar day in the hotel's time zone: due from its time until the
// next check time (or midnight), late 30 minutes after its time, missed once the next time starts.
import { z } from 'zod'
import { addDays, calendarDateIn } from './dates.ts'

export const DEFAULT_ROOM_CHECK_TIMES = ['10:00', '16:00', '22:00'] as const
export const ROOM_CHECK_TIMES_MAX = 6
export const ROOM_CHECK_LATE_MINUTES = 30
// A check from the outbox older than this, or ahead of the server, is compared at the server's time.
export const ROOM_CHECK_MAX_AGE_DAYS = 7
export const DISCREPANCY_REASON_MIN = 3
export const DISCREPANCY_REASON_MAX = 200

export const ROOM_MARKS = ['occupied', 'vacant'] as const
export type RoomMark = (typeof ROOM_MARKS)[number]
export const ROOM_MARK_LABELS: Record<RoomMark, string> = {
  occupied: 'Occupied',
  vacant: 'Vacant',
}

// skipper: the system says vacant, the room was found used. sleeper: the system says occupied, the
// room was found empty. Never shown to the person who did the check.
export const DISCREPANCY_KINDS = ['skipper', 'sleeper'] as const
export type DiscrepancyKind = (typeof DISCREPANCY_KINDS)[number]

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
export const checkTimeSchema = z.string().regex(HHMM, 'Use a time like 10:00.')

// 1–6 times, each HH:MM, no repeats; kept sorted.
export const checkTimesSchema = z
  .array(checkTimeSchema)
  .min(1, 'Keep at least one check time.')
  .max(ROOM_CHECK_TIMES_MAX, `Use ${ROOM_CHECK_TIMES_MAX} check times or fewer.`)
  .refine((times) => new Set(times).size === times.length, 'Each check time only once.')
  .transform((times) => [...times].sort())

const minutesOf = (time: string) => {
  const [h = 0, m = 0] = time.split(':').map(Number)
  return h * 60 + m
}

// "10:05" in the hotel's time zone.
export function wallClock(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(at)
}

export type CheckSlot = {
  // The calendar day and the check time it belongs to.
  date: string
  time: string
  // Late from 30 minutes after its time.
  late: boolean
}

// The check due now: the latest check time at or before now today. Before the first time of the
// day, nothing is due (yesterday's last one was missed at midnight).
export function currentSlot(
  times: readonly string[],
  now: Date,
  timeZone: string,
): CheckSlot | null {
  const date = calendarDateIn(timeZone, now)
  const nowMinutes = minutesOf(wallClock(now, timeZone))
  const started = [...times].sort().filter((time) => minutesOf(time) <= nowMinutes)
  const time = started.at(-1)
  if (!time) return null
  return { date, time, late: nowMinutes - minutesOf(time) >= ROOM_CHECK_LATE_MINUTES }
}

// The night a moment belongs to, for the room a stay held then (stay_room_segments are per night):
// before the hotel's check-out time it is still last night, from it on tonight.
export function nightAt(at: Date, timeZone: string, checkOutTime: string): string {
  const date = calendarDateIn(timeZone, at)
  return wallClock(at, timeZone) < checkOutTime.slice(0, 5) ? addDays(date, -1) : date
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// "Room check due · floor 4"
export const dueWords = (floor: number) => `Room check due · floor ${floor}`

// "10:00 room check not done · floor 4"
export const lateWords = (time: string, floor: number) =>
  `${time} room check not done · floor ${floor}`

// "Room check sent · 14 rooms · 1 difference". Never says which, nor skipper or sleeper.
export const sentWords = (rooms: number, differences: number) =>
  `Room check sent · ${plural(rooms, 'room')}${differences ? ` · ${plural(differences, 'difference')}` : ''}`

export const CHECK_SAVED_OFFLINE = "Saved on this device · sends when you're back online"

// "Submit room check · 5 left", or "Submit room check" once every room is marked.
export const submitWords = (left: number) =>
  left > 0 ? `Submit room check · ${left} left` : 'Submit room check'

// "Room 406 · shown vacant, found used at 10:00 (attendant: Blessing Udo)": facts only.
export function discrepancyWords(d: {
  kind: DiscrepancyKind
  roomNumber: string
  slot: string
  checkedByName: string
}): string {
  const what = d.kind === 'skipper' ? 'shown vacant, found used' : 'shown occupied, found empty'
  return `Room ${d.roomNumber} · ${what} at ${d.slot} (attendant: ${d.checkedByName})`
}

// "1 room discrepancy not resolved", the night audit check that holds Run.
export const openDiscrepanciesWords = (n: number) =>
  `${plural(n, 'room discrepancy', 'room discrepancies')} not resolved`
