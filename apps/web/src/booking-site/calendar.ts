// The price calendar: which day can be picked, what a pick does, and how it's drawn. Pure, so it's
// tested without a browser. The server prices and opens every night; nothing here does money maths.
import type { SiteCalendar } from '@vento/shared'
import {
  addDays,
  addMonths,
  dayWords,
  esc,
  LEFT,
  monthWords,
  nightsOf,
  partyWords,
  RIGHT,
  weekday,
} from './html'

export type Stay = {
  arrival: string | null
  departure: string | null
  adults: number
  children: number
  rooms: number
}
export type Dates = Pick<Stay, 'arrival' | 'departure'> & { side: 'in' | 'out' }
export type Day = SiteCalendar['days'][number]
// A night's day, null when it can't be booked at all (past, over a year ahead), undefined while its
// month isn't loaded.
export type Lookup = (date: string) => Day | null | undefined

export const LIMITS = { adults: [1, 6], children: [0, 4], rooms: [1, 4] } as const
const MAX_NIGHTS = 30

const canArrive = (day: Day | null | undefined) => Boolean(day?.open && !day.noArrival)

// Every night up to the leaving day is free. A month not loaded yet is left to the server.
export function canLeave(arrival: string, departure: string, look: Lookup): boolean {
  const nights = nightsOf(arrival, departure)
  if (nights < 1 || nights > MAX_NIGHTS) return false
  for (let i = 0; i < nights; i++) {
    const day = look(addDays(arrival, i))
    if (day === null || day?.open === false) return false
  }
  return true
}

const leaving = (now: Dates, date: string) =>
  now.side === 'out' && now.arrival !== null && date > now.arrival ? now.arrival : null

export function canPick(now: Dates, date: string, look: Lookup): boolean {
  const from = leaving(now, date)
  return canArrive(look(date)) || Boolean(from && canLeave(from, date, look))
}

// The first pick is the arrival, the second the leaving day. A pick past a full night starts again
// from there rather than refusing.
export function pick(now: Dates, date: string, look: Lookup): Dates {
  const from = leaving(now, date)
  if (from && canLeave(from, date, look)) return { arrival: from, departure: date, side: 'in' }
  if (!canArrive(look(date))) return now
  const keeps = !from && now.departure && canLeave(date, now.departure, look)
  return { arrival: date, departure: keeps ? now.departure : null, side: 'out' }
}

// The nights a stay from this arrival needs, when the one picked is shorter.
export function shortBy(now: Dates, look: Lookup): number | null {
  if (!now.arrival || !now.departure) return null
  const least = look(now.arrival)?.minStay ?? 1
  return nightsOf(now.arrival, now.departure) < least ? least : null
}

export type CalendarView = {
  dates: Dates
  stay: Stay
  month: string
  first: string
  last: string
  look: Lookup
  guestsOpen: boolean
  loading: boolean
  error: string
  // "₦360,000", the cheapest room for the stay once it's known.
  fromText: string | null
  showsPrices: boolean
  // Some night is cheaper than the others.
  hasLowest: boolean
  // No room on the site takes this many in one room.
  tooMany: boolean
}

function dayCell(view: CalendarView, date: string): string {
  const { dates, look } = view
  const day = look(date)
  const { arrival, departure } = dates
  const end = date === arrival || date === departure
  const off = !canPick(dates, date, look)
  const full = Boolean(day && !day.open && !view.tooMany)
  const band = arrival && departure && date >= arrival && date <= departure
  const edge = date === arrival ? ' from' : date === departure ? ' to' : ''
  const words =
    !day || view.tooMany
      ? ''
      : full
        ? ', full'
        : `, from ${day.priceText}${day.noArrival ? ', no arrivals' : ''}`
  return `<div class="day${band ? ` band${edge}` : ''}"><button type="button" data-act="day" data-k="${date}" tabindex="-1" aria-pressed="${end}"${off ? ' disabled' : ''}${full ? ' class="full"' : day?.lowest ? ' class="low"' : ''}><span class="sr">${esc(dayWords(date) + words)}</span><b aria-hidden="true">${Number(date.slice(8))}</b><i aria-hidden="true">${full ? 'Full' : esc(day?.shortText ?? '')}</i></button></div>`
}

function monthGrid(view: CalendarView): string {
  // The first month opens on the week of the first arrival: no rows of days already gone.
  const monday = addDays(view.first, -((weekday(view.first) + 6) % 7))
  const start = monday.startsWith(view.month) ? monday : `${view.month}-01`
  const blanks = '<span></span>'.repeat((weekday(start) + 6) % 7)
  const days: string[] = []
  for (let d = start; d.startsWith(view.month); d = addDays(d, 1)) days.push(dayCell(view, d))
  const heads = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    .map((h) => `<span aria-hidden="true" class="head">${h}</span>`)
    .join('')
  return `<div class="grid" id="days" role="group" aria-label="${monthWords(view.month)}"${view.loading ? ' aria-busy="true"' : ''}>${heads}${blanks}${days.join('')}</div>`
}

function dateButton(act: string, label: string, date: string | null, on: boolean, empty: string) {
  return `<button type="button" class="date${on ? ' on' : ''}" data-act="${act}" data-k="${act}"><small>${label}</small><b>${date ? dayWords(date) : empty}</b></button>`
}

const STEPS = [
  ['adults', 'Adults in each room'],
  ['children', 'Children in each room'],
  ['rooms', 'Rooms'],
] as const

function guests(view: CalendarView): string {
  const { stay, guestsOpen } = view
  const rows = STEPS.map(([key, label]) => {
    const [low, high] = LIMITS[key]
    const n = stay[key]
    const button = (by: number, word: string, sign: string, off: boolean) =>
      `<button type="button" class="round" data-act="step" data-key="${key}" data-by="${by}" data-k="${key}${by}" aria-label="${word} ${label.toLowerCase()}"${off ? ' disabled' : ''}>${sign}</button>`
    return `<div class="row"><span>${label}</span><span class="stepper">${button(-1, 'Fewer', '−', n <= low)}<b aria-live="polite">${n}</b>${button(1, 'More', '+', n >= high)}</span></div>`
  }).join('')
  return `<div class="guests"><button type="button" class="row" data-act="guests" data-k="guests" aria-expanded="${guestsOpen}"><b>${partyWords(stay)}</b><span class="go">${guestsOpen ? 'Done' : 'Change'}</span></button>${guestsOpen ? `<div class="rows">${rows}</div>` : ''}</div>`
}

// "Stays from Wed 23 Dec are at least 2 nights", with the way out.
export function shortNotice(view: Pick<CalendarView, 'dates' | 'look'>): string {
  const least = shortBy(view.dates, view.look)
  if (!least || !view.dates.arrival) return ''
  return `<div role="status" class="sun in"><span>Stays from ${dayWords(view.dates.arrival)} are at least ${least} nights.</span><button type="button" data-act="nights" data-nights="${least}">Make it ${least} nights</button></div>`
}

function action(view: CalendarView): string {
  const { arrival, departure } = view.dates
  const least = shortBy(view.dates, view.look)
  const ready = arrival && departure && !least
  const words = !arrival
    ? 'Choose your dates'
    : !departure
      ? 'Now choose when you leave'
      : least
        ? `At least ${least} nights from this date`
        : view.fromText
          ? `See rooms from ${view.fromText}`
          : 'See rooms'
  return `<button type="button" class="main" data-act="rooms" data-k="rooms"${ready ? '' : ' disabled'}>${esc(words)}</button>`
}

export function renderCalendar(view: CalendarView): string {
  const { dates, month } = view
  const ready = Boolean(dates.arrival && dates.departure)
  const move = (by: number, label: string, icon: string, off: boolean) =>
    `<button type="button" class="round plain" data-act="month" data-by="${by}" data-k="month${by}" aria-label="${label}"${off ? ' disabled' : ''}>${icon}</button>`
  return `<section id="cal" class="card cal" aria-label="Choose your dates">
<div class="two">${dateButton('in', 'Arrive', dates.arrival, dates.side === 'in' && !ready, 'Pick a date')}${dateButton('out', 'Leave', dates.departure, dates.side === 'out', dates.arrival ? 'Pick a date' : 'Then this')}</div>
<div class="row">${move(-1, 'Previous month', LEFT, addMonths(month, -1) < view.first.slice(0, 7))}<b aria-live="polite">${monthWords(month)}</b>${move(1, 'Next month', RIGHT, addMonths(month, 1) > view.last.slice(0, 7))}</div>
${monthGrid(view)}
${shortNotice(view)}${view.tooMany ? `<p role="status" class="sun">No room takes ${partyWords({ ...view.stay, rooms: 1 })}. Put fewer in each room and add another room.</p>` : ''}<p role="alert" class="error">${esc(view.error)}</p>
${view.showsPrices ? `<p class="note">Our lowest price for each night, taxes included.${view.hasLowest ? ' <b>Green</b> is the best value.' : ''}</p>` : ''}
${guests(view)}
${action(view)}
</section>`
}
