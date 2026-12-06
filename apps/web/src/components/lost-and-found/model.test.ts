import { describe, expect, it } from 'vitest'
import { foundWords } from './model'

describe('foundWords', () => {
  it('names the room or place, then the date and time at the hotel', () => {
    const at = '2026-11-25T12:52:00.000Z'
    expect(foundWords({ roomNumber: '403', place: null, foundAt: at }, 'Africa/Lagos')).toBe(
      '403 · 25 Nov 13:52',
    )
    expect(foundWords({ roomNumber: null, place: 'Lobby', foundAt: at }, 'Africa/Lagos')).toBe(
      'Lobby · 25 Nov 13:52',
    )
  })
})
