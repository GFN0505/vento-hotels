import { describe, expect, it } from 'vitest'
import { isEarlyCheckIn } from './early.ts'

const lagos = (iso: string) => new Date(`${iso}+01:00`)

describe('early check-in', () => {
  it('is before the check-in time on the arrival date', () => {
    expect(isEarlyCheckIn(lagos('2026-12-25T09:30'), 'Africa/Lagos', '2026-12-25', '14:00')).toBe(
      true,
    )
    expect(isEarlyCheckIn(lagos('2026-12-25T14:00'), 'Africa/Lagos', '2026-12-25', '14:00')).toBe(
      false,
    )
  })

  // Retest R-3: 00:26 on 25 Dec, arriving 23 Dec, read "Early check-in · before 14:00".
  it('never calls a late arrival early, whatever the time of day', () => {
    expect(isEarlyCheckIn(lagos('2026-12-25T00:26'), 'Africa/Lagos', '2026-12-23', '14:00')).toBe(
      false,
    )
  })

  it("reads the date on the hotel's clock, not UTC", () => {
    // 23:30 UTC on 24 Dec is 00:30 on 25 Dec in Lagos.
    const at = new Date('2026-12-24T23:30:00Z')
    expect(isEarlyCheckIn(at, 'Africa/Lagos', '2026-12-25', '14:00')).toBe(true)
    expect(isEarlyCheckIn(at, 'Africa/Lagos', '2026-12-24', '14:00')).toBe(false)
  })
})
