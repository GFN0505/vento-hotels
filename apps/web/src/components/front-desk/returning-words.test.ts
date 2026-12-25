import { describe, expect, it } from 'vitest'
import { alreadyBookedWords, onFileLine } from './returning-words'

describe('a returning guest on the walk-in (P2-8)', () => {
  it('says the guest is already in house, and where', () => {
    expect(
      alreadyBookedWords('Testwalkin', {
        reservationNumber: 'VI-2612-0994',
        state: 'in_house',
        hotelName: 'Kora Victoria Island',
        roomNumber: '305',
        arrival: '2026-12-23',
        departure: '2026-12-24',
      }),
    ).toBe(
      'Testwalkin is already in house at Kora Victoria Island, room 305 (VI-2612-0994, 23–24 Dec 2026).',
    )
  })

  it('says when a booking is still to come', () => {
    expect(
      alreadyBookedWords('Testwalkin', {
        reservationNumber: 'VI-2612-0995',
        state: 'upcoming',
        hotelName: 'Kora Victoria Island',
        roomNumber: null,
        arrival: '2027-01-10',
        departure: '2027-01-13',
      }),
    ).toBe(
      'Testwalkin has a booking coming up at Kora Victoria Island (VI-2612-0995, 10–13 Jan 2027).',
    )
  })

  it('names the ID photo on file with the masked number only', () => {
    const line = onFileLine(
      {
        reusableDocument: {
          id: 'd',
          capturedAt: '2026-12-23T09:00:00Z',
          contentType: 'image/jpeg',
        },
        idType: 'nin',
        idNumberMasked: '•••••••8901',
      } as never,
      'Africa/Lagos',
    )
    expect(line).toMatch(/^ID photo on file from 23 Dec 2026 · .+ •••••••8901$/)
  })
})
