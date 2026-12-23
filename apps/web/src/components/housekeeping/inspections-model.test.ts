// Inspections on the phone: results still in the outbox laid over the server's list, the next room
// to open, and each row's words (spec: stage-2-inspections.md).
import type { InspectionRoom, Inspections } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { Queued } from '@/offline/outbox-rules'
import { inspectionLine, nextToInspect, toInspect, withQueuedResults } from './inspections-model'

const room = (number: string, facts: Partial<InspectionRoom> = {}): InspectionRoom => ({
  assignmentId: `a-${number}`,
  roomId: `r-${number}`,
  number,
  floor: Number(number.slice(0, 1)),
  roomTypeName: 'Deluxe King',
  status: 'done',
  housekeepingStatus: 'clean',
  occupancy: 'vacant',
  arrivalToday: false,
  attendant: { id: 'b', name: 'Blessing Udo' },
  doneAt: '2026-11-25T06:38:00.000Z',
  checklist: { kind: 'departure', items: ['Strip and remake bed', 'Final look'] },
  fails: 0,
  last: null,
  own: false,
  ...facts,
})

const data = (rooms: InspectionRoom[]): Inspections => ({
  hotel: {
    id: 'h',
    name: 'Kora Victoria Island',
    businessDate: '2026-11-25',
    timeZone: 'Africa/Lagos',
  },
  inspector: { id: 'g', name: 'Grace Akpan' },
  rooms,
})

const result = (
  number: string,
  kind: 'pass' | 'fail',
  state: 'waiting' | 'attention' = 'waiting',
): Queued => ({
  kind: 'housekeeping.inspect',
  input: {
    idempotencyKey: `k-${number}-${kind}`,
    propertyId: 'h',
    assignmentId: `a-${number}`,
    result: kind,
    occurredAt: '2026-11-25T09:55:00.000Z',
    failedItems: kind === 'fail' ? ['Final look'] : [],
    note: kind === 'fail' ? 'Bath mat missing.' : undefined,
  },
  memberId: 'g',
  byName: 'Grace Akpan',
  label: `${number} ${kind}`,
  state,
})

describe('withQueuedResults', () => {
  const list = data([
    room('404', { doneAt: '2026-11-25T06:10:00.000Z' }),
    room('502', { arrivalToday: true, doneAt: '2026-11-25T06:38:00.000Z' }),
    room('405', { doneAt: '2026-11-25T08:00:00.000Z' }),
  ])

  it('keeps the server order with nothing waiting: an arrival first, then the longest waiting', () => {
    expect(withQueuedResults(list, []).map((r) => r.number)).toEqual(['502', '404', '405'])
  })

  it('shows a pass and a fail at once, saved on this device, in their sections', () => {
    const shown = withQueuedResults(list, [result('502', 'pass'), result('404', 'fail')])
    expect(shown.map((r) => [r.number, r.section, r.saved])).toEqual([
      ['405', 'to_inspect', false],
      ['404', 'sent_back', true],
      ['502', 'inspected', true],
    ])
    expect(shown[1]).toMatchObject({
      status: 'reclean',
      housekeepingStatus: 'dirty',
      fails: 1,
      last: { by: 'Grace Akpan', items: ['Final look'], note: 'Bath mat missing.' },
    })
    // A refused one isn't laid over (it waits for a person to read it).
    expect(withQueuedResults(list, [result('502', 'pass', 'attention')])[0]?.saved).toBe(false)
  })

  it('opens the next room to inspect, skipping your own', () => {
    const shown = withQueuedResults(
      data([room('502', { arrivalToday: true }), room('404', { own: true }), room('405')]),
      [],
    )
    expect(toInspect(shown).map((r) => r.number)).toEqual(['502', '405'])
    expect(nextToInspect(shown, 'a-502')?.number).toBe('405')
    expect(nextToInspect(shown, 'a-405')?.number).toBe('502')
  })
})

describe('inspectionLine', () => {
  const words = (facts: Partial<InspectionRoom>) =>
    inspectionLine(withQueuedResults(data([room('502', facts)]), [])[0] as never, 'Africa/Lagos')

  it('says who cleaned it, when, and why it is urgent', () => {
    expect(words({ arrivalToday: true })).toBe(
      'Cleaned by Blessing U. · 07:38 · arrival today · Deluxe King',
    )
    expect(words({ fails: 2 })).toBe(
      'Cleaned by Blessing U. · 07:38 · sent back 2 times · Deluxe King',
    )
  })

  it('says where a room sent back or inspected stands', () => {
    const last = { by: 'Grace Akpan', at: '2026-11-25T10:02:00.000Z', items: [], note: null }
    expect(words({ status: 'reclean', fails: 2, last })).toBe(
      'Back to Blessing U. · 11:02 · 2 times · Deluxe King',
    )
    expect(words({ status: 'in_progress', fails: 1, last })).toBe(
      'Being cleaned again by Blessing U. · 11:02 · Deluxe King',
    )
    expect(words({ status: 'inspected', last })).toBe('Inspected by Grace A. · 11:02 · Deluxe King')
  })
})
