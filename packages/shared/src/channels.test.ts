import { describe, expect, it } from 'vitest'
import { ratesWaitSeconds } from './channels.ts'

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 26, 9, 0, seconds))

describe('when grouped prices go to channels', () => {
  it('waits 45 seconds after the last change, 3 minutes at most from the first', () => {
    expect(ratesWaitSeconds(at(0), at(0), at(0))).toBe(45)
    expect(ratesWaitSeconds(at(0), at(30), at(40))).toBe(35)
    expect(ratesWaitSeconds(at(0), at(30), at(75))).toBe(0)
    // Someone still editing: the first change is not held past 3 minutes.
    expect(ratesWaitSeconds(at(0), at(170), at(175))).toBe(5)
    expect(ratesWaitSeconds(at(0), at(179), at(181))).toBe(0)
  })
})
