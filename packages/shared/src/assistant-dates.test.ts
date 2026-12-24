// Round 2 N12: the booking assistant's dates against the hotel's date. On 23 Dec 2026 a guest asked
// for "20–22 Dec" and was quoted 20–22 Dec 2027 with no word of the year.
import { describe, expect, it } from 'vitest'
import { replyNamesYears, stayDatesWords, stayYearCheck } from './assistant-dates.ts'

const today = '2026-12-23'
const check = (arrival: string, departure: string, guestText = 'A room for 2 adults please') =>
  stayYearCheck({ arrival, departure, today, guestText })

describe('the assistant’s dates (N12)', () => {
  it('asks about day-and-month dates that passed this year, rather than quoting next year’s', () => {
    expect(check('2027-12-20', '2027-12-22', 'do you have a room for 20–22 Dec?')).toEqual({
      kind: 'ask',
      note: "20–22 Dec 2026 has passed this year. Don't check prices or send a link yet: ask the guest whether they mean 20–22 Dec 2027.",
      question: 'Those dates have passed this year. Did you mean 20–22 Dec 2027?',
    })
  })

  it('asks when the model used this year’s dates that have already gone', () => {
    expect(check('2026-12-20', '2026-12-22')).toMatchObject({
      kind: 'ask',
      question: '20–22 Dec 2026 has passed. Did you mean 20–22 Dec 2027?',
    })
  })

  it('uses dates still to come this year as they are', () => {
    expect(check('2026-12-28', '2026-12-30')).toEqual({ kind: 'ok' })
    expect(check('2026-12-23', '2026-12-24')).toEqual({ kind: 'ok' })
    // Arriving this year, leaving next: this year's dates.
    expect(check('2026-12-30', '2027-01-02')).toEqual({ kind: 'ok' })
  })

  it('takes next year’s dates soon to come, and says the year', () => {
    expect(check('2027-01-05', '2027-01-07', 'any room 5–7 Jan?')).toEqual({
      kind: 'say_year',
      year: '2027',
      words: '5–7 Jan 2027',
      note: 'These dates are in 2027. Write the dates with the year in your reply: 5–7 Jan 2027.',
    })
    // 183 days ahead still counts as soon; 184 is asked about.
    expect(check('2027-06-24', '2027-06-25').kind).toBe('say_year')
    expect(check('2027-06-25', '2027-06-26').kind).toBe('ask')
  })

  it('takes a year the guest named, and says it', () => {
    expect(check('2027-12-20', '2027-12-22', 'a room for 20–22 Dec 2027').kind).toBe('say_year')
    expect(check('2027-12-20', '2027-12-22', '20 to 22 Dec next year').kind).toBe('say_year')
  })

  it('suggests the next time passed dates come round from today, not the model’s year + 1', () => {
    // The model chose 2025: the suggestion is 2027, the next 20–22 Dec after 23 Dec 2026.
    expect(check('2025-12-20', '2025-12-22')).toMatchObject({
      question: '20–22 Dec 2025 has passed. Did you mean 20–22 Dec 2027?',
    })
    // Earlier today's year but still to come later this year would be this year: 25 Dec 2025 → 2026.
    expect(check('2025-12-25', '2025-12-27')).toMatchObject({
      question: '25–27 Dec 2025 has passed. Did you mean 25–27 Dec 2026?',
    })
  })

  it('takes "next year" only for the year after today’s', () => {
    expect(check('2028-12-20', '2028-12-22', '20 to 22 Dec next year').kind).toBe('ask')
    expect(check('2027-12-20', '2027-12-22', '20 to 22 Dec next year').kind).toBe('say_year')
  })

  it('builds real dates around 29 Feb', () => {
    // 29 Feb 2028 asked on 10 Jan 2027 without a year: this year's equivalent is 28 Feb, a real date.
    expect(
      stayYearCheck({
        arrival: '2028-02-29',
        departure: '2028-03-02',
        today: '2027-01-10',
        guestText: '29 Feb to 2 Mar',
      }),
    ).toMatchObject({
      kind: 'ask',
      question: 'Did you mean 28 Feb–2 Mar 2027 or 29 Feb–2 Mar 2028?',
    })
    expect(check('2024-02-29', '2024-03-02')).toMatchObject({
      question: '29 Feb–2 Mar 2024 has passed. Did you mean 28 Feb–2 Mar 2027?',
    })
  })

  it('asks which year when the model moved dates still to come into next year', () => {
    expect(check('2027-12-28', '2027-12-30')).toMatchObject({
      kind: 'ask',
      question: 'Did you mean 28–30 Dec 2026 or 28–30 Dec 2027?',
    })
    expect(check('2028-03-01', '2028-03-03')).toMatchObject({
      kind: 'ask',
      question: 'Did you mean 1–3 Mar 2028?',
    })
  })

  it('writes stays across months and years plainly', () => {
    expect(stayDatesWords('2027-12-20', '2027-12-22')).toBe('20–22 Dec 2027')
    expect(stayDatesWords('2027-01-30', '2027-02-02')).toBe('30 Jan–2 Feb 2027')
    expect(stayDatesWords('2026-12-30', '2027-01-02')).toBe('30 Dec 2026–2 Jan 2027')
  })

  it('checks the reply names every year it must', () => {
    expect(replyNamesYears('Deluxe King for 20–22 Dec 2027: ₦300,000', ['2027'])).toBe(true)
    expect(replyNamesYears('Deluxe King for 20–22 Dec: ₦300,000', ['2027'])).toBe(false)
    expect(replyNamesYears('Anything', [])).toBe(true)
  })
})
