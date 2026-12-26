import { describe, expect, it } from 'vitest'
import { ago, refreshWords, statusWords } from './format'

const base = {
  canEdit: true,
  lastSuccessAt: null,
  failedAt: null,
  retryAt: null,
  timeZone: 'Africa/Lagos',
}

describe('what a refresh from Channex found', () => {
  const channel = (name: string) => ({ id: name, name })
  const rate = (id: string) => ({ id, title: id, roomTypeId: 'twin' })
  const none = { channels: [], providerRooms: { roomTypes: [], ratePlans: [] } }
  const some = {
    channels: [channel('Expedia')],
    providerRooms: {
      roomTypes: [{ id: 'twin', title: 'Twin' }],
      ratePlans: [rate('a'), rate('b')],
    },
  }
  it('names what was added and removed', () => {
    expect(refreshWords(none, some)).toBe('New in Channex: Expedia, 1 room type, 2 rate plans.')
    expect(refreshWords(some, { ...some, channels: [channel('Airbnb')] })).toBe(
      'New in Channex: Airbnb. No longer there: Expedia.',
    )
  })
  it('says when nothing was', () => {
    expect(refreshWords(some, some)).toBe('Refreshed. Nothing added or removed in Channex.')
  })
})

describe('channel status words', () => {
  it('says up to date, and since when', () => {
    const now = Date.parse('2026-12-08T13:34:00Z')
    expect(
      statusWords({ ...base, state: 'up_to_date', lastSuccessAt: '2026-12-08T13:32:00Z' }, now)
        ?.text,
    ).toBe('Channels up to date · 2 min ago')
  })
  it('says when a push failed and when it retries, in the hotel’s time', () => {
    expect(
      statusWords({
        ...base,
        state: 'failing',
        failedAt: '2026-12-08T13:32:00Z',
        retryAt: '2026-12-08T13:37:00Z',
      }),
    ).toEqual({
      text: 'Channels: last push failed 14:32 · retrying at 14:37',
      tone: 'bad',
      link: 'log',
    })
  })
  it('shows "not connected" only to who can connect', () => {
    expect(statusWords({ ...base, state: 'not_connected' })?.link).toBe('setup')
    expect(statusWords({ ...base, state: 'not_connected', canEdit: false })).toBeNull()
    expect(statusWords({ ...base, state: 'off' })).toBeNull()
  })
  it('counts minutes, hours and days', () => {
    const now = Date.parse('2026-12-08T12:00:00Z')
    expect(ago('2026-12-08T11:59:50Z', now)).toBe('just now')
    expect(ago('2026-12-08T09:00:00Z', now)).toBe('3 h ago')
    expect(ago('2026-12-07T10:00:00Z', now)).toBe('yesterday')
  })
})
