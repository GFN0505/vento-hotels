import { describe, expect, it } from 'vitest'
import { isKept, isKeptThroughLock, withoutTyped } from './saved-data'

describe('isKept', () => {
  it('keeps reference data for opening offline, nothing else', () => {
    expect(isKept([['organization', 'current'], { type: 'query' }])).toBe(true)
    expect(isKept([['properties', 'list'], { input: { pageSize: 100 }, type: 'query' }])).toBe(true)
    expect(isKept([['roomTypes', 'list'], { type: 'query' }])).toBe(true)
    expect(isKept([['rooms', 'list'], { type: 'query' }])).toBe(true)
    expect(isKept([['rooms', 'summary'], { type: 'query' }])).toBe(true)
    expect(isKept([['properties', 'get'], { type: 'query' }])).toBe(true)
    expect(isKept([['entities', 'list'], { type: 'query' }])).toBe(true)
    expect(isKept([['rooms', 'get'], { type: 'query' }])).toBe(false)
    expect(isKept([['members', 'list'], { type: 'query' }])).toBe(false)
    expect(isKept([['audit', 'list'], { type: 'query' }])).toBe(false)
    expect(isKept(['session'])).toBe(false)
  })
})

describe('withoutTyped', () => {
  const query = (path: string[], data: unknown) => ({
    queryKey: [path, { type: 'query' }],
    queryHash: path.join('.'),
    state: { data, status: 'success' },
  })

  it('drops what people typed from work orders and power readings before saving (brick 13)', () => {
    const order = {
      number: 'WO-0001',
      category: 'ac',
      title: 'Mr Okafor says the AC is warm',
      location: null,
      reportedByName: 'Blessing Udo',
      resolutionNote: null,
    }
    const state = {
      mutations: [],
      queries: [
        query(['workOrders', 'board'], { counts: { open: 1 }, items: [order] }),
        query(['powerLog', 'get'], { days: [{ dieselUsed: '810', note: 'Guest in 702 asked' }] }),
        query(['housekeeping', 'board'], { rooms: [{ number: '502' }] }),
      ],
    } as unknown as Parameters<typeof withoutTyped>[0]
    const saved = withoutTyped(state).queries.map((q) => q.state.data)
    expect(saved[0]).toEqual({
      counts: { open: 1 },
      items: [{ ...order, title: '', reportedByName: '', resolutionNote: null }],
    })
    expect(saved[1]).toEqual({ days: [{ dieselUsed: '810', note: null }] })
    expect(saved[2]).toEqual({ rooms: [{ number: '502' }] })
  })

  it('keeps the floor Homes out of what survives a PIN lock', () => {
    for (const path of ['housekeeping.board', 'workOrders.board', 'powerLog.get']) {
      expect(isKept([path.split('.'), { type: 'query' }])).toBe(true)
      expect(isKeptThroughLock([path.split('.'), { type: 'query' }])).toBe(false)
    }
  })

  it("keeps a POS tablet's menu, table map and outlet through a PIN lock (Stage 3 brick 2)", () => {
    for (const path of ['pos.menu', 'pos.floor', 'pos.thisDevice']) {
      expect(isKept([path.split('.'), { type: 'query' }])).toBe(true)
      expect(isKeptThroughLock([path.split('.'), { type: 'query' }])).toBe(true)
    }
  })
})
