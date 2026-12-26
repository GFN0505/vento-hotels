// The Channex adapter against payloads recorded from Channex's API docs (docs.channex.io, API v1:
// ARI, rate limits, channels, room types and rate plans options). No live calls: `fetch` is
// replaced, so this runs in CI without a key.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ChannelProviderRejected,
  ChannelProviderUnavailable,
  RevisionUnreadable,
} from '../provider.ts'
import { luhn, parseChannexWebhook, revisionsOf, withoutCard } from './bookings.ts'
import {
  ARI_CALLS_PER_MINUTE,
  BATCH_SIZE,
  ChannexProvider,
  NOT_ANSWERING,
  WRONG_CREDENTIALS,
} from './client.ts'
import { availabilityItems, restrictionItems } from './mapping.ts'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'))

const PROPERTY = '716305c4-561a-4561-a187-7f5b8aeb5920'
const ROOM = '994d1375-dbbd-4072-8724-b2ab32ce781b'
const RATE = 'bab451e7-9ab1-4cc4-aa16-107bf7bbabb2'
const credentials = { providerPropertyId: PROPERTY, apiKey: 'chx-test-key-0123456789' }

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown }

// A fake Channex: answers each call with the next recorded response.
function channex(
  responses: { status?: number; body: unknown; headers?: Record<string, string> }[],
) {
  const calls: Call[] = []
  let clock = 0
  const sleeps: number[] = []
  const provider = new ChannexProvider({
    baseUrl: 'https://staging.channex.io/api/v1',
    fetch: async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        headers: init?.headers as Record<string, string>,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      const next = responses.shift() ?? { body: fixture('ari-success') }
      return new Response(JSON.stringify(next.body), {
        status: next.status ?? 200,
        headers: next.headers ?? {},
      })
    },
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms)
      clock += ms
    },
  })
  return { provider, calls, sleeps }
}

const rate = (date: string, extra: Partial<{ rate: string | null; stopSell: boolean }> = {}) => ({
  providerRatePlanId: RATE,
  date,
  rate: '177375.00' as string | null,
  stopSell: false,
  closedToArrival: false,
  minStayArrival: 1,
  ...extra,
})

describe('Channex adapter', () => {
  it('sends availability then restrictions in the documented shape, nights merged into ranges', async () => {
    const { provider, calls } = channex([])
    const result = await provider.pushAri(credentials, {
      today: '2026-12-08',
      availability: [
        { providerRoomTypeId: ROOM, date: '2026-12-07', availability: 3 },
        { providerRoomTypeId: ROOM, date: '2026-12-08', availability: 3 },
        { providerRoomTypeId: ROOM, date: '2026-12-09', availability: 3 },
        { providerRoomTypeId: ROOM, date: '2026-12-10', availability: 2 },
      ],
      rates: [
        rate('2026-12-08'),
        rate('2026-12-09'),
        rate('2026-12-10', { rate: '190000.00' }),
        rate('2026-12-11', { stopSell: true, rate: '190000.00' }),
      ],
    })
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ['POST', 'https://staging.channex.io/api/v1/availability'],
      ['POST', 'https://staging.channex.io/api/v1/restrictions'],
    ])
    expect(calls[0]?.headers['user-api-key']).toBe(credentials.apiKey)
    // 7 Dec is in the past for the hotel: never sent.
    expect(calls[0]?.body).toEqual({
      values: [
        {
          property_id: PROPERTY,
          room_type_id: ROOM,
          date_from: '2026-12-08',
          date_to: '2026-12-09',
          availability: 3,
        },
        {
          property_id: PROPERTY,
          room_type_id: ROOM,
          date_from: '2026-12-10',
          date_to: '2026-12-10',
          availability: 2,
        },
      ],
    })
    expect(calls[1]?.body).toEqual({
      values: [
        {
          property_id: PROPERTY,
          rate_plan_id: RATE,
          date_from: '2026-12-08',
          date_to: '2026-12-09',
          rate: '177375.00',
          stop_sell: false,
          closed_to_arrival: false,
          min_stay_arrival: 1,
        },
        {
          property_id: PROPERTY,
          rate_plan_id: RATE,
          date_from: '2026-12-10',
          date_to: '2026-12-10',
          rate: '190000.00',
          stop_sell: false,
          closed_to_arrival: false,
          min_stay_arrival: 1,
        },
        {
          property_id: PROPERTY,
          rate_plan_id: RATE,
          date_from: '2026-12-11',
          date_to: '2026-12-11',
          rate: '190000.00',
          stop_sell: true,
          closed_to_arrival: false,
          min_stay_arrival: 1,
        },
      ],
    })
    expect(result.values).toBe(5)
    // One task id per call, for the sync log and Channex's support.
    expect(result.taskIds).toHaveLength(2)
  })

  it('treats a 200 with warnings as refused, in words for the sync log', async () => {
    const { provider } = channex([{ body: fixture('restrictions-warning') }])
    const push = provider.pushAri(credentials, {
      today: '2026-12-08',
      availability: [],
      rates: [rate('2026-12-14')],
    })
    await expect(push).rejects.toBeInstanceOf(ChannelProviderRejected)
    await expect(
      channex([{ body: fixture('restrictions-warning') }]).provider.pushAri(credentials, {
        today: '2026-12-08',
        availability: [],
        rates: [rate('2026-12-14')],
      }),
    ).rejects.toThrow('Channex refused a value for 2026-12-14: rate: must be greater than 0')
  })

  it('still sends the prices when Channex refuses an availability call, then says why', async () => {
    const { provider, calls } = channex([{ status: 422, body: fixture('validation-error') }])
    await expect(
      provider.pushAri(credentials, {
        today: '2026-12-08',
        availability: [{ providerRoomTypeId: ROOM, date: '2026-12-08', availability: 1 }],
        rates: [rate('2026-12-08')],
      }),
    ).rejects.toThrow("Validation Error: date_from can't be in the past")
    expect(calls.map((c) => c.url.split('/').at(-1))).toEqual(['availability', 'restrictions'])
  })

  it('sends a full resync of 20 room types as 2 calls', async () => {
    const { provider, calls } = channex([])
    const nights = Array.from({ length: 500 }, (_, i) =>
      new Date(Date.UTC(2026, 11, 8) + i * 86_400_000).toISOString().slice(0, 10),
    )
    // No two nights in a row alike: the most values a hotel of 20 types can have.
    const types = Array.from({ length: 20 }, (_, i) => `type-${i}`)
    await provider.pushAri(credentials, {
      today: '2026-12-08',
      availability: types.flatMap((type) =>
        nights.map((date, i) => ({ providerRoomTypeId: type, date, availability: i % 2 })),
      ),
      rates: types.flatMap((type) =>
        nights.map((date, i) => ({
          ...rate(date, { rate: i % 2 ? '100000.00' : '120000.00' }),
          providerRatePlanId: type,
        })),
      ),
    })
    expect(calls).toHaveLength(2)
  })

  it('maps 401, 429 (with Retry-After), 422 and 5xx', async () => {
    const one = {
      today: '2026-12-08',
      availability: [{ providerRoomTypeId: ROOM, date: '2026-12-08', availability: 1 }],
      rates: [],
    }
    await expect(
      channex([{ status: 401, body: fixture('unauthorized') }]).provider.pushAri(credentials, one),
    ).rejects.toThrow(WRONG_CREDENTIALS)
    const slow = channex([
      { status: 429, body: fixture('too-many-requests'), headers: { 'retry-after': '30' } },
    ]).provider.pushAri(credentials, one)
    await expect(slow).rejects.toBeInstanceOf(ChannelProviderUnavailable)
    await slow.catch((error: ChannelProviderUnavailable) => {
      expect(error.retryAfterSeconds).toBe(30)
    })
    await expect(
      channex([{ status: 422, body: fixture('validation-error') }]).provider.pushAri(
        credentials,
        one,
      ),
    ).rejects.toThrow("Validation Error: date_from can't be in the past")
    await expect(
      channex([{ status: 503, body: {} }]).provider.pushAri(credentials, one),
    ).rejects.toThrow(NOT_ANSWERING)
  })

  it('keeps to 10 ARI calls a minute per property and endpoint, in batches', async () => {
    const { provider, calls, sleeps } = channex([])
    const days = ARI_CALLS_PER_MINUTE * BATCH_SIZE + 1
    // Alternating values so no two nights merge: 100,001 items, 11 calls.
    const availability = Array.from({ length: days }, (_, i) => ({
      providerRoomTypeId: ROOM,
      date: new Date(Date.UTC(2026, 11, 8) + i * 86_400_000).toISOString().slice(0, 10),
      availability: i % 2,
    }))
    await provider.pushAri(credentials, { today: '2026-12-08', availability, rates: [] })
    expect(calls).toHaveLength(ARI_CALLS_PER_MINUTE + 1)
    expect((calls[0]?.body as { values: unknown[] } | undefined)?.values).toHaveLength(BATCH_SIZE)
    // The 11th waited for the minute to pass.
    expect(sleeps).toHaveLength(1)
    expect(sleeps[0]).toBeGreaterThanOrEqual(60_000)
  })

  it('checks a connection, pages the channels and reads the room types and rate plans', async () => {
    const { provider, calls } = channex([
      { body: fixture('property') },
      { body: fixture('channels-page-1') },
      { body: fixture('channels-page-2') },
      { body: fixture('room-types-options') },
      { body: fixture('rate-plans-options') },
    ])
    expect(await provider.checkConnection(credentials)).toEqual({
      propertyName: 'Kora Victoria Island',
    })
    expect(await provider.listChannels(credentials)).toEqual([
      { id: 'e1b2c3d4-0001-4a63-9a5e-2b7f0f3f6d1c', name: 'Booking.com' },
      { id: 'e1b2c3d4-0002-4a63-9a5e-2b7f0f3f6d1c', name: 'Expedia' },
      { id: 'e1b2c3d4-0003-4a63-9a5e-2b7f0f3f6d1c', name: 'Airbnb' },
    ])
    expect(calls[1]?.url).toContain(
      `/channels?filter[property_id]=${PROPERTY}&pagination[page]=1&pagination[limit]=100`,
    )
    expect(calls[2]?.url).toContain('pagination[page]=2')
    expect(await provider.listProviderRooms(credentials)).toEqual({
      roomTypes: [{ id: ROOM, title: 'Executive King' }],
      ratePlans: [{ id: RATE, title: 'Best Available Rate', roomTypeId: ROOM }],
    })
  })

  it('refuses a property id Channex does not know as wrong credentials', async () => {
    const { provider } = channex([{ status: 404, body: { errors: { code: 'not_found' } } }])
    await expect(provider.checkConnection(credentials)).rejects.toThrow(WRONG_CREDENTIALS)
  })

  it('answers "not answering" when the network fails', async () => {
    const provider = new ChannexProvider({
      baseUrl: 'https://staging.channex.io/api/v1',
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
    await expect(provider.checkConnection(credentials)).rejects.toThrow(NOT_ANSWERING)
  })

  it('merges only consecutive nights with the same values', () => {
    expect(
      availabilityItems(
        PROPERTY,
        [
          { providerRoomTypeId: ROOM, date: '2026-12-10', availability: -1 },
          { providerRoomTypeId: ROOM, date: '2026-12-12', availability: -1 },
        ],
        '2026-12-08',
      ).map((item) => [item.date_from, item.date_to, item.availability]),
    ).toEqual([
      ['2026-12-10', '2026-12-10', 0],
      ['2026-12-12', '2026-12-12', 0],
    ])
    expect(restrictionItems(PROPERTY, [rate('2026-12-01')], '2026-12-08')).toEqual([])
    // A plan Vento stops sending: stop sell with no price.
    const [closed] = restrictionItems(
      PROPERTY,
      [{ ...rate('2026-12-09'), rate: null, stopSell: true }],
      '2026-12-08',
    )
    expect(closed).not.toHaveProperty('rate')
    expect(closed?.stop_sell).toBe(true)
  })
})

type Revision = { data: { id: string; attributes: Record<string, unknown> } }
const feedOf = (...revisions: Revision[]) => ({
  meta: { total: revisions.length, page: 1, limit: 100 },
  data: revisions.map((r) => ({ type: 'booking_revision', ...r.data })),
})

describe('Channex booking revisions', () => {
  it('pulls the feed for the property, oldest first, card data dropped before anything is kept', async () => {
    const { provider, calls } = channex([{ body: fixture('booking-revisions-feed') }])
    const [fetched, ...rest] = await provider.fetchRevisions(credentials)
    expect(rest).toHaveLength(0)
    expect(calls[0]?.method).toBe('GET')
    expect(calls[0]?.url).toContain('/booking_revisions/feed?')
    expect(calls[0]?.url).toContain(`filter[property_id]=${PROPERTY}`)
    expect(calls[0]?.url).toContain('order[inserted_at]=asc')
    expect(calls[0]?.headers['user-api-key']).toBe(credentials.apiKey)
    expect(fetched?.summary).toEqual({
      providerRevisionId: 'a3e8b5c1-7f0e-4d7a-9a0b-2b4f1c3d5e60',
      providerBookingId: '4f1e2d3c-5b6a-4789-8a0b-c1d2e3f4a5b6',
      kind: 'new',
      channelName: 'Booking.com',
      channelReference: '4705123456',
      revisionAt: '2026-12-08T10:03:29.335485',
    })
    const stored = JSON.stringify(fetched?.raw)
    expect(stored).not.toContain('411111')
    expect(stored).not.toContain('guarantee')
    expect(stored).not.toContain('cvv')
    expect(fetched?.raw.card_removed).toBe(true)
    // Contact details stay: Channex removes them once acknowledged, so they are kept first.
    expect(stored).toContain('aokafor.123456@guest.booking.com')
  })

  it('stops paging on an empty feed', async () => {
    const { provider, calls } = channex([{ body: fixture('booking-revisions-empty') }])
    expect(await provider.fetchRevisions(credentials)).toEqual([])
    expect(calls).toHaveLength(1)
  })

  it('reads a stored revision in Vento terms', async () => {
    const { provider } = channex([{ body: fixture('booking-revisions-feed') }])
    const [fetched] = await provider.fetchRevisions(credentials)
    const revision = provider.parseRevision(fetched?.raw)
    expect(revision).toMatchObject({
      kind: 'new',
      channelName: 'Booking.com',
      channelReference: '4705123456',
      arrival: '2026-12-12',
      departure: '2026-12-14',
      currency: 'NGN',
      total: '330000.00',
      paidBy: 'ota',
      guest: {
        firstName: 'Ada',
        lastName: 'Okafor',
        email: 'aokafor.123456@guest.booking.com',
        phone: '+2348030001111',
      },
      notes: 'Late arrival, around 22:00',
    })
    expect(revision.rooms).toEqual([
      {
        providerRoomTypeId: ROOM,
        providerRatePlanId: RATE,
        arrival: '2026-12-12',
        departure: '2026-12-14',
        adults: 2,
        children: 0,
        nights: [
          { date: '2026-12-12', price: '165000.00' },
          { date: '2026-12-13', price: '165000.00' },
        ],
      },
    ])
  })

  it('reads modified and cancelled revisions, times comparable as text', () => {
    const [modified, cancelled] = revisionsOf(
      feedOf(
        fixture('booking-revision-modified') as Revision,
        fixture('booking-revision-cancelled') as Revision,
      ),
    )
    expect(modified?.summary.kind).toBe('modified')
    // "…11:15:02.1" padded so it sorts after "…10:03:29.335485".
    expect(modified?.summary.revisionAt).toBe('2026-12-08T11:15:02.100000')
    expect(cancelled?.summary.kind).toBe('cancelled')
    expect(cancelled?.summary.channelReference).toBe('4705123456')
    expect((cancelled?.summary.revisionAt ?? '') > (modified?.summary.revisionAt ?? '')).toBe(true)
  })

  it('refuses a revision it cannot read, saying which field', async () => {
    const { provider } = channex([])
    expect(() => provider.parseRevision({ id: 'x', status: 'new' })).toThrow(RevisionUnreadable)
  })

  it('acknowledges a revision, and takes a 404 as already acknowledged', async () => {
    const { provider, calls } = channex([
      { body: fixture('ack-success') },
      {
        status: 404,
        body: { errors: { code: 'resource_not_found', title: 'Resource Not Found' } },
      },
    ])
    await provider.ackRevision(credentials, 'a3e8b5c1-7f0e-4d7a-9a0b-2b4f1c3d5e60')
    await provider.ackRevision(credentials, 'gone')
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.url).toMatch(/\/booking_revisions\/a3e8b5c1-7f0e-4d7a-9a0b-2b4f1c3d5e60\/ack$/)
    expect(calls[1]?.url).toMatch(/\/booking_revisions\/gone\/ack$/)
  })

  it('fails an ack Channex refuses for another reason', async () => {
    const { provider } = channex([{ status: 401, body: fixture('unauthorized') }])
    await expect(provider.ackRevision(credentials, 'x')).rejects.toThrow(WRONG_CREDENTIALS)
  })

  it('takes a booking webhook as a cue to pull, anything else as nothing', () => {
    expect(parseChannexWebhook(fixture('webhook-booking'))).toEqual({
      kind: 'booking',
      providerRevisionId: 'a3e8b5c1-7f0e-4d7a-9a0b-2b4f1c3d5e60',
    })
    expect(parseChannexWebhook({ event: 'non_acked_booking', payload: {} })).toEqual({
      kind: 'booking',
      providerRevisionId: null,
    })
    expect(parseChannexWebhook({ event: 'ari', payload: {} })).toEqual({ kind: 'other' })
    expect(parseChannexWebhook('nonsense')).toEqual({ kind: 'other' })
  })

  it('drops card fields at any depth and says so', () => {
    const { value, removed } = withoutCard({
      a: 1,
      rooms: [{ guarantee: { card_number: '4111' } }],
      deep: { cvv: '123', keep: 'yes' },
    })
    expect(removed).toBe(true)
    expect(value).toEqual({ a: 1, rooms: [{}], deep: { keep: 'yes' } })
    expect(withoutCard({ guarantee: null }).removed).toBe(false)
  })

  it('drops a card under any name at any depth, keeps "company", and blanks card numbers in notes', () => {
    const { value, removed } = withoutCard({
      customer: { company: 'Acme Energy Ltd', phone: '+2348030001111' },
      ota_reservation_code: '4111111111111111',
      rooms: [{ meta: { vcc: { CardNumber: '4111111111111111', CVC: '123', ExpiryMonth: 12 } } }],
      payment: { pan: '5555555555554444', expand: true },
      notes: 'Pay with 4111 1111 1111 1111 please; room 4705123456; call 08030001111',
    })
    expect(removed).toBe(true)
    expect(value).toEqual({
      customer: { company: 'Acme Energy Ltd', phone: '+2348030001111' },
      // The booking's own reference is never taken for a card.
      ota_reservation_code: '4111111111111111',
      rooms: [{ meta: { vcc: {} } }],
      payment: { expand: true },
      notes: 'Pay with [card number removed] please; room 4705123456; call 08030001111',
    })
    expect(luhn('4111111111111111')).toBe(true)
    expect(luhn('4111111111111112')).toBe(false)
  })
})
