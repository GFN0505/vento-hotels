// Round 2 N12: the booking assistant never quotes or links another year's dates without saying so.
// A guest writes "20–22 Dec" and the model picks the year; on 23 Dec 2026 it picked 2027 and said
// nothing. Before check_availability or build_booking_link runs, Vento checks the year the model
// chose against the hotel's date ("today": its business date or calendar date, whichever is later)
// and what the guest wrote since the hotel's last message:
// - dates before today: passed, nothing is checked, the guest is asked which dates they mean;
// - this year: fine;
// - a later year the guest named ("2027", "next year"): fine, and the reply must say the year;
// - a later year the guest didn't name: if those day-and-month dates are still to come this year,
//   or already passed this year but more than ASSISTANT_NEXT_YEAR_ASK_DAYS away next year (20 Dec,
//   asked on 23 Dec), the guest is asked; if they come round soon (5 Jan, asked on 23 Dec), the
//   dates are used and the reply must say the year.
import { nightsBetween } from './dates.ts'

// Past this many days ahead, day-and-month dates that passed this year are asked about, not assumed.
export const ASSISTANT_NEXT_YEAR_ASK_DAYS = 183

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const parts = (date: string) => {
  const [y = '', m = '1', d = '1'] = date.split('-')
  return { year: y, month: MONTHS[Number(m) - 1] ?? '', day: String(Number(d)) }
}

// "20–22 Dec 2027", "30 Dec–2 Jan 2027", "30 Dec 2026–2 Jan 2027"
export function stayDatesWords(arrival: string, departure: string): string {
  const a = parts(arrival)
  const b = parts(departure)
  if (a.year !== b.year) return `${a.day} ${a.month} ${a.year}–${b.day} ${b.month} ${b.year}`
  if (a.month !== b.month) return `${a.day} ${a.month}–${b.day} ${b.month} ${b.year}`
  return `${a.day}–${b.day} ${b.month} ${b.year}`
}

export type StayYearCheck =
  | { kind: 'ok' }
  | { kind: 'say_year'; year: string; words: string; note: string }
  // `note` tells the model what to do; `question` is how the guest can be asked.
  | { kind: 'ask'; note: string; question: string }

const withYear = (date: string, year: number) => `${year}${date.slice(4)}`

// Whether the guest wrote the year (or "next year") themselves.
const namesYear = (text: string, year: string) =>
  new RegExp(`\\b${year}\\b`).test(text) || (/\bnext year\b/i.test(text) && year !== '')

export function stayYearCheck(input: {
  arrival: string
  departure: string
  today: string
  guestText: string
}): StayYearCheck {
  const { arrival, departure, today } = input
  const words = stayDatesWords(arrival, departure)
  const year = Number(today.slice(0, 4))
  if (arrival < today) {
    const next = Number(arrival.slice(0, 4)) + 1
    const later = stayDatesWords(
      withYear(arrival, next),
      withYear(departure, Number(departure.slice(0, 4)) + 1),
    )
    return {
      kind: 'ask',
      note: `${words} has already passed. Don't check prices or send a link: ask the guest which dates they mean.`,
      question: `${words} has passed. Did you mean ${later}?`,
    }
  }
  const arrivalYear = Number(arrival.slice(0, 4))
  if (arrivalYear === year) return { kind: 'ok' }
  const sayYear: StayYearCheck = {
    kind: 'say_year',
    year: String(arrivalYear),
    words,
    note: `These dates are in ${arrivalYear}. Write the dates with the year in your reply: ${words}.`,
  }
  if (namesYear(input.guestText, String(arrivalYear))) return sayYear
  const shift = arrivalYear - year
  const thisYear = stayDatesWords(
    withYear(arrival, year),
    withYear(departure, Number(departure.slice(0, 4)) - shift),
  )
  if (shift === 1 && withYear(arrival, year) < today) {
    if (nightsBetween(today, arrival) <= ASSISTANT_NEXT_YEAR_ASK_DAYS) return sayYear
    return {
      kind: 'ask',
      note: `${thisYear} has passed this year. Don't check prices or send a link yet: ask the guest whether they mean ${words}.`,
      question: `Those dates have passed this year. Did you mean ${words}?`,
    }
  }
  const choice = shift === 1 ? `${thisYear} or ${words}` : words
  return {
    kind: 'ask',
    note: `The guest didn't say the year. Don't check prices or send a link yet: ask whether they mean ${choice}.`,
    question: `Did you mean ${choice}?`,
  }
}

// The reply says every year it must (a quote or link for dates outside this year).
export const replyNamesYears = (text: string, years: Iterable<string>): boolean =>
  [...years].every((year) => new RegExp(`\\b${year}\\b`).test(text))
