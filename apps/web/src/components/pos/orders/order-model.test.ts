import { itemsWords, newId, type PosFloor, placeWords, roomOrders, tableState } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { Queued } from '@/offline/outbox-rules'
import {
  lineGroups,
  missingChoice,
  noBill,
  previewLine,
  type SoldItem,
  shownFloor,
  toggleChoice,
} from './order-model'

const outletId = newId()
const tableId = newId()
const side = {
  id: newId(),
  name: 'Side',
  rule: 'one_optional' as const,
  options: [{ id: newId(), name: 'Fried plantain', price: '3000.00' }],
}
const prep = {
  id: newId(),
  name: 'Preparation',
  rule: 'any' as const,
  options: [
    { id: newId(), name: 'Extra pepper', price: '0.00' },
    { id: newId(), name: 'No onions', price: '0.00' },
  ],
}
const tilapia: SoldItem = {
  id: newId(),
  name: 'Grilled tilapia',
  categoryId: newId(),
  stationId: newId(),
  taxCategory: 'food',
  available: true,
  prices: [{ outletId, price: '24000.00' }],
  groups: [side, prep],
}
const floor: PosFloor = {
  outlet: {
    id: outletId,
    name: 'Calabash restaurant',
    kind: 'restaurant',
    pricesIncludeTaxes: true,
  },
  tables: [{ id: tableId, area: 'Main hall', name: '4', seats: 4, shape: 'square' }],
  checks: [],
}
const at = '2026-11-25T18:05:00.000Z'
const base = { memberId: 'm', label: 'x', outletId, state: 'waiting' as const }
const stamp = { propertyId: newId(), idempotencyKey: newId(), occurredAt: at }

describe('POS order model', () => {
  it('prices tilapia with fried plantain at ₦27,000.00 and keeps the group order', () => {
    const choices = toggleChoice(
      prep,
      toggleChoice(side, {}, side.options[0]?.id ?? ''),
      prep.options[1]?.id ?? '',
    )
    const line = previewLine({
      id: newId(),
      item: tilapia,
      outletId,
      seat: 1,
      quantity: 1,
      choices,
      note: null,
      addedByName: 'Emeka Nwosu',
    })
    expect(line).toMatchObject({ unitPrice: '27000.00', lineTotal: '27000.00', status: 'new' })
    expect(line?.modifiers.map((m) => m.name)).toEqual(['Fried plantain', 'No onions'])
    // Tapping the chosen optional side again clears it; pick-any toggles.
    expect(toggleChoice(side, choices, side.options[0]?.id ?? '')[side.id]).toEqual([])
    expect(missingChoice([{ ...side, rule: 'one_required' }], {})?.name).toBe('Side')
    // Not sold at another outlet.
    expect(
      previewLine({
        id: newId(),
        item: tilapia,
        outletId: newId(),
        seat: null,
        quantity: 1,
        choices: {},
        note: null,
        addedByName: 'E',
      }),
    ).toBeUndefined()
  })

  it('shows queued commands on the map: open, add, covers, remove and send, in order', () => {
    const checkId = newId()
    const line = (name: string, total: string) => ({
      id: newId(),
      seat: null,
      itemId: newId(),
      name,
      stationId: newId(),
      quantity: 1,
      unitPrice: total,
      lineTotal: total,
      note: null,
      status: 'new' as const,
      sentAt: null,
      addedByName: 'Emeka Nwosu',
      modifiers: [],
    })
    const asun = line('Asun', '10000.00')
    const lager = line('Star lager', '4000.00')
    const queue = [
      {
        ...base,
        kind: 'pos.check.open',
        input: { ...stamp, id: checkId, outletId, tableId, covers: 2 },
        serverName: 'Emeka Nwosu',
      },
      {
        ...base,
        kind: 'pos.check.addLines',
        input: { ...stamp, checkId, lines: [] },
        preview: [asun, lager],
      },
      { ...base, kind: 'pos.check.setCovers', input: { ...stamp, checkId, covers: 3 } },
      {
        ...base,
        kind: 'pos.check.voidUnsent',
        input: { ...stamp, checkId, lineId: asun.id, reason: 'changed_mind' },
      },
      {
        ...base,
        kind: 'pos.check.send',
        input: { ...stamp, checkId, occurredAt: '2026-11-25T19:34:00.000Z' },
      },
    ] as Queued[]
    const shown = shownFloor(floor, queue)
    const [check] = shown.checks
    expect(check).toMatchObject({ id: checkId, covers: 3, total: '4000.00', number: 0 })
    expect(check?.lines.map((l) => [l.name, l.status])).toEqual([['Star lager', 'sent']])
    expect(shown.savedHere.has(lager.id)).toBe(true)
    expect(lineGroups(check?.lines ?? []).sent[0]?.at).toBe('2026-11-25T19:34:00.000Z')
    // Another outlet's commands, and refused ones, stay off this map.
    const elsewhere = shownFloor(floor, [
      { ...queue[0], outletId: newId() } as Queued,
      { ...queue[0], state: 'attention' } as Queued,
    ])
    expect(elsewhere.checks).toHaveLength(0)
  })

  it('shows a room-service order opened offline with its room and guest', () => {
    const roomId = newId()
    const stayId = newId()
    const id = newId()
    const queue = [
      {
        ...base,
        kind: 'pos.check.open',
        input: { ...stamp, id, outletId, room: { roomId, stayId }, covers: 1 },
        serverName: 'Emeka Nwosu',
        room: { number: '502', guestName: 'Mr Daniel Mensah' },
      },
    ] as Queued[]
    const shown = shownFloor({ ...floor, tables: [] }, queue)
    const [check] = roomOrders(shown.checks)
    expect(check).toMatchObject({
      id,
      tableId: null,
      room: { roomId, stayId, number: '502', guestName: 'Mr Daniel Mensah' },
    })
    expect(check && placeWords(check, [])).toBe('Room 502')
    expect(check && itemsWords(check)).toBe('Nothing yet')
  })

  it('turns a table amber after 25 minutes with nothing sent', () => {
    const now = Date.parse('2026-11-25T19:00:00.000Z')
    const check = {
      id: newId(),
      number: 1,
      outletId,
      tableId,
      room: null,
      covers: 2,
      serverMemberId: newId(),
      serverName: 'Emeka Nwosu',
      openedAt: '2026-11-25T18:30:00.000Z',
      businessDate: '2026-11-25',
      total: '0.00',
      lines: [],
      ...noBill(),
    }
    expect(tableState([], now)).toBe('free')
    expect(tableState([check], now)).toBe('waiting')
    expect(tableState([{ ...check, openedAt: '2026-11-25T18:50:00.000Z' }], now)).toBe('seated')
  })
})
