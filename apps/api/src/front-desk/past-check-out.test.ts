import { describe, expect, it } from 'vitest'
import { pastCheckOut } from './past-check-out.ts'

const lagos = { businessDate: '2026-11-30', timeZone: 'Africa/Lagos', checkOutTime: '12:00' }
// Lagos is UTC+1 all year.
const at = (iso: string) => new Date(iso)

describe('pastCheckOut', () => {
  it('is false before and at the check-out time, true after it, on the hotel clock', () => {
    expect(pastCheckOut('2026-11-30', lagos, at('2026-11-30T10:30:00Z'))).toBe(false) // 11:30
    expect(pastCheckOut('2026-11-30', lagos, at('2026-11-30T11:00:30Z'))).toBe(false) // 12:00
    expect(pastCheckOut('2026-11-30', lagos, at('2026-11-30T11:01:00Z'))).toBe(true) // 12:01
    expect(pastCheckOut('2026-11-30', lagos, at('2026-11-30T20:00:00Z'))).toBe(true) // 21:00
  })

  it("uses the hotel's own check-out time", () => {
    const early = { ...lagos, checkOutTime: '11:00:00' }
    expect(pastCheckOut('2026-11-30', early, at('2026-11-30T10:30:00Z'))).toBe(true) // 11:30
  })

  it("reads the clock in the hotel's time zone, not UTC", () => {
    // 11:30 UTC is 12:30 in Lagos but 06:30 in New York.
    const now = at('2026-11-30T11:30:00Z')
    expect(pastCheckOut('2026-11-30', lagos, now)).toBe(true)
    expect(pastCheckOut('2026-11-30', { ...lagos, timeZone: 'America/New_York' }, now)).toBe(false)
  })

  it('stays overdue after midnight until night audit moves the business date', () => {
    // 00:30 on 1 Dec in Lagos; the business date is still 30 Nov.
    expect(pastCheckOut('2026-11-30', lagos, at('2026-11-30T23:30:00Z'))).toBe(true)
    // Due out before the business date: always overdue.
    expect(pastCheckOut('2026-11-29', lagos, at('2026-11-30T08:00:00Z'))).toBe(true)
  })

  it('makes nobody overdue early when the business date is ahead of the calendar', () => {
    // Night audit closed 30 Nov at 23:00; it's 23:30 on 30 Nov, the business date is 1 Dec.
    const rolled = { ...lagos, businessDate: '2026-12-01' }
    expect(pastCheckOut('2026-12-01', rolled, at('2026-11-30T22:30:00Z'))).toBe(false)
  })

  it('is false for stays leaving after the business date', () => {
    expect(pastCheckOut('2026-12-01', lagos, at('2026-11-30T20:00:00Z'))).toBe(false)
  })
})
