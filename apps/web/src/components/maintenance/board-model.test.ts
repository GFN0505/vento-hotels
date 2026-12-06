import type { WorkOrderCard } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { boardLine, headlineOf, lanesOf, matchesArea, occupiedWords } from './board-model'

let n = 0
const card = (patch: Partial<WorkOrderCard> = {}): WorkOrderCard => {
  n += 1
  return {
    id: `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`,
    number: `WO-${String(n).padStart(4, '0')}`,
    status: 'open',
    priority: 'normal',
    area: 'room',
    category: 'ac',
    title: 'AC not cooling',
    room: { id: '00000000-0000-7000-8000-000000000999', number: '503', occupancy: 'stayover' },
    location: null,
    reportedByName: 'Blessing Udo',
    reportedAt: '2026-11-25T08:00:00Z',
    assignee: null,
    outOfOrderTo: null,
    resolvedAt: null,
    resolvedBusinessDate: null,
    resolutionNote: null,
    hasPhoto: false,
    ...patch,
  }
}

describe('maintenance board', () => {
  it('filters by area and Mine', () => {
    const sani = '00000000-0000-7000-8000-00000000000a'
    const kitchen = card({ area: 'kitchen', room: null, location: 'Main kitchen' })
    const mine = card({ status: 'assigned', assignee: { id: sani, name: 'Sani Bello' } })
    expect(matchesArea(kitchen, 'kitchen', sani)).toBe(true)
    expect(matchesArea(kitchen, 'room', sani)).toBe(false)
    expect(matchesArea(mine, 'mine', sani)).toBe(true)
    expect(matchesArea(kitchen, 'mine', sani)).toBe(false)
    expect(matchesArea(mine, 'mine', undefined)).toBe(false)
  })

  it('puts each card in its column and says the header line', () => {
    const lanes = lanesOf([
      card(),
      card({ status: 'assigned' }),
      card({ status: 'in_progress' }),
      card({ status: 'resolved' }),
    ])
    expect(Object.values(lanes).map((cards) => cards.length)).toEqual([1, 1, 1, 1])
    expect(boardLine({ open: 6, urgent: 2, outOfOrder: 2 })).toBe(
      '6 open · 2 urgent · 2 rooms out of order',
    )
    expect(boardLine({ open: 1, urgent: 0, outOfOrder: 1 })).toBe(
      '1 open · 0 urgent · 1 room out of order',
    )
  })

  it('names the card by its room or location, occupied or vacant', () => {
    expect(headlineOf(card())).toBe('503 · AC not cooling')
    expect(headlineOf(card({ room: null, location: 'Lobby lift', title: 'Door sensor' }))).toBe(
      'Lobby lift · Door sensor',
    )
    expect(occupiedWords(card())).toBe('Occupied')
    expect(occupiedWords(card({ room: { id: 'x', number: '401', occupancy: 'arrival' } }))).toBe(
      'Vacant',
    )
    expect(occupiedWords(card({ room: null, location: 'Main kitchen' }))).toBeNull()
  })
})
