// "Guest since" (fix brief D47): the earlier of the profile's creation and its first stay.
import { describe, expect, it } from 'vitest'
import { guestSince } from './profile.ts'

describe('guestSince', () => {
  const created = new Date('2026-12-23T09:15:00.000Z')

  it('uses the first stay when it began before the profile was made (an import, a merge)', () => {
    expect(guestSince(created, '2026-12-13')).toBe('2026-12-13T00:00:00.000Z')
  })

  it('uses the creation date with no stay yet, or a first stay after it', () => {
    expect(guestSince(created, null)).toBe('2026-12-23T09:15:00.000Z')
    expect(guestSince(created, '2027-01-04')).toBe('2026-12-23T09:15:00.000Z')
  })
})
