import { describe, expect, it } from 'vitest'
import { countWords, heldUntilWords, minutesLeft, seenWords } from './format'

const now = Date.parse('2026-12-08T14:00:00.000Z') // 15:00 in Lagos

describe('transfers to confirm', () => {
  it('says when a hold ends at the hotel, with the day when it is not today', () => {
    expect(heldUntilWords('2026-12-08T15:30:00.000Z', 'Africa/Lagos', now)).toBe('Held until 16:30')
    expect(heldUntilWords('2026-12-09T08:00:00.000Z', 'Africa/Lagos', now)).toBe(
      'Held until 09:00, 9 Dec',
    )
  })

  it('counts the minutes left only under half an hour', () => {
    expect(minutesLeft('2026-12-08T14:30:00.000Z', now)).toBeNull()
    expect(minutesLeft('2026-12-08T14:12:00.000Z', now)).toBe(12)
    expect(minutesLeft('2026-12-08T13:50:00.000Z', now)).toBe(0)
  })

  it("shows the Front desk count only when transfers wait, with how many say they've paid", () => {
    expect(countWords({ awaiting: 0, saidPaid: 0 })).toBeNull()
    expect(countWords({ awaiting: 3, saidPaid: 0 })).toBe('3')
    expect(countWords({ awaiting: 3, saidPaid: 1 })).toBe('3 · 1 says paid')
    expect(countWords({ awaiting: 3, saidPaid: 2 })).toBe('3 · 2 say paid')
  })

  it('names the amount, account and description in the tick box', () => {
    expect(
      seenWords({ amount: '81000.00', account: 'Zenith Bank ••••4471', number: 'VI-2612-0001' }),
    ).toBe("I've seen ₦81,000.00 in Zenith Bank ••••4471 with VI-2612-0001 as the description")
  })
})
