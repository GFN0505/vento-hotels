import { describe, expect, it } from 'vitest'
import type { Queued } from './outbox-rules'
import {
  actionsOf,
  badgeOf,
  bodyOf,
  discardCopy,
  hotelIdOf,
  kindName,
  noteOf,
  savedAt,
  syncCount,
  syncQueueView,
} from './sync-queue-model'

const input = (key: string) => ({ idempotencyKey: key, occurredAt: '2026-12-06T10:00:00.000Z' })

const status = (key: string, memberId: string, extra: Partial<Queued> = {}): Queued =>
  ({
    kind: 'rooms.setStatus',
    state: 'waiting',
    memberId,
    label: '502 marked dirty',
    input: { ...input(key), propertyId: 'vi', roomId: 'r', status: 'dirty' },
    ...extra,
  }) as Queued

const payment = (extra: Partial<Queued> = {}): Queued =>
  ({
    kind: 'payments.take',
    state: 'attention',
    problem: 'refused',
    message: '₦14,500.00 · POS · Room 405: The shift is closed.',
    memberId: 'chidi',
    shiftId: 's',
    propertyId: 'vi',
    label: '₦14,500.00 · POS · Room 405',
    input: input('p'),
    ...extra,
  }) as Queued

const checkIn = (problem: 'refused' | 'unsent'): Queued =>
  ({
    kind: 'stays.checkIn',
    state: 'attention',
    problem,
    message: "Daniel Mensah's check-in to 502 couldn't sync: 502 is out of order.",
    memberId: 'chidi',
    label: 'Daniel Mensah checked in to 502',
    guestName: 'Daniel Mensah',
    roomNumber: '502',
    sealed: '',
    input: { ...input('c'), propertyId: 'vi', stayId: 's' },
  }) as Queued

describe('sync queue', () => {
  it("shows only the signed-in person's changes and counts everyone else's", () => {
    const list = [
      status('a', 'grace'),
      status('b', 'blessing'),
      status('c', 'blessing', { state: 'attention', problem: 'kept', message: 'Kept as clean.' }),
      status('d', 'peter'),
    ]
    const view = syncQueueView(list, 'blessing')
    expect(view.waiting.map((item) => item.input.idempotencyKey)).toEqual(['b'])
    expect(view.attention.map((item) => item.input.idempotencyKey)).toEqual(['c'])
    expect(view.others).toBe(2)
    expect(syncCount(list, 'blessing')).toEqual({ total: 2, needsYou: 1 })
    expect(syncQueueView(list, undefined).others).toBe(4)
  })

  it('names every kind, and a kind added later reads as a change', () => {
    expect(kindName('rooms.setStatus')).toBe('Room status')
    expect(kindName('stays.checkIn')).toBe('Check-in')
    expect(kindName('payments.take')).toBe('Payment')
    expect(kindName('housekeeping.progress')).toBe('My rooms')
    expect(kindName('housekeeping.inspect')).toBe('Inspection')
    expect(kindName('workOrders.report')).toBe('Fault report')
    expect(kindName('roomChecks.submit')).toBe('Room check')
    expect(savedAt(status('a', 'grace'))).toBe('2026-12-06T10:00:00.000Z')
    const check: Queued = {
      kind: 'roomChecks.submit',
      input: {
        idempotencyKey: 'b',
        propertyId: 'hotel',
        floor: 4,
        date: '2026-12-06',
        time: '10:00',
        checkedAt: '2026-12-06T10:03:00.000Z',
        marks: [{ roomId: 'room', found: 'occupied' }],
      },
      memberId: 'grace',
      label: 'Room check · floor 4 · 10:00',
      state: 'waiting',
    }
    expect(savedAt(check)).toBe('2026-12-06T10:03:00.000Z')
    expect(kindName('minibar.post')).toBe('Minibar')
    expect(kindName('lostItems.log')).toBe('Lost and found')
    expect(kindName('powerLog.save')).toBe('Power log')
    expect(kindName('lostFound.log')).toBe('Change')
  })

  it('offers OK for a change kept out by a later one, with no discard to confirm', () => {
    const kept = status('a', 'grace', {
      state: 'attention',
      problem: 'kept',
      message: "502's status changed to clean by Grace Akpan at 17:38. Kept as clean.",
    })
    expect(actionsOf(kept)).toEqual(['ok'])
    expect(badgeOf(kept)).toBe('Changed meanwhile')
    expect(bodyOf(kept)).toContain('Kept as clean.')
  })

  it('offers Retry for a refused change (and Discard unless a payment), Open check-in for a check-in', () => {
    // No record of a discard on the server yet: a payment stays until Vento has it.
    expect(actionsOf(payment())).toEqual(['retry'])
    expect(noteOf(payment())).toContain('the money is always accounted for')
    expect(noteOf(checkIn('refused'))).toBeUndefined()
    expect(badgeOf(payment())).toBe('Needs you')
    // The title already names the change; the body is the reason alone.
    expect(bodyOf(payment())).toBe('The shift is closed.')
    expect(actionsOf(checkIn('refused'))).toEqual(['open-check-in', 'discard'])
    expect(actionsOf(checkIn('unsent'))).toEqual(['open-check-in', 'discard'])
    expect(actionsOf(status('a', 'grace'))).toEqual([])
    expect(actionsOf(status('b', 'grace', { state: 'attention', message: 'No.' }))).toEqual([
      'retry',
      'discard',
    ])
  })

  it('reads a change saved before reasons were kept as refused', () => {
    const legacy = status('a', 'grace', { state: 'attention' })
    expect(actionsOf(legacy)).toEqual(['retry', 'discard'])
    expect(bodyOf(legacy)).toBe("Vento didn't apply this change.")
  })

  it('says what a discard loses, in plain words', () => {
    expect(discardCopy(checkIn('refused'))).toEqual({
      title: "Discard Daniel Mensah's check-in to 502?",
      body: "It's removed from this device. The ID details typed for it were already deleted. Check Daniel Mensah in again from Arrivals.",
      confirm: 'Discard check-in',
    })
    expect(discardCopy(status('a', 'grace')).title).toBe('Discard “502 marked dirty”?')
  })

  it('finds the hotel on the command or its input', () => {
    expect(hotelIdOf(payment())).toBe('vi')
    expect(hotelIdOf(status('a', 'grace'))).toBe('vi')
  })
})
