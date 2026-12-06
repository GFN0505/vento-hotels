import { describe, expect, it } from 'vitest'
import {
  disposalsFor,
  keptUntilOf,
  logLostItemInputSchema,
  lostItemNumber,
  lostItemStatusWords,
} from './lost-and-found.ts'

const item = {
  status: 'stored' as const,
  idDocuments: false,
  keptUntil: '2027-02-22',
  contacted: false,
  closedOn: null,
  disposal: null,
}

describe('lost and found rules', () => {
  it('numbers items per hotel and keeps them the retention days', () => {
    expect(lostItemNumber(12)).toBe('LF-0012')
    expect(keptUntilOf('2026-11-24', 90)).toBe('2027-02-22')
  })

  it('says how long is left, then Due to dispose; ID documents from day one', () => {
    expect(lostItemStatusWords(item, '2026-11-25')).toBe('Kept · 89 days left')
    expect(lostItemStatusWords(item, '2027-02-22')).toBe('Kept · last day')
    expect(lostItemStatusWords({ ...item, contacted: true }, '2026-11-25')).toBe('Guest contacted')
    expect(lostItemStatusWords(item, '2027-02-23')).toBe('Due to dispose')
    expect(lostItemStatusWords({ ...item, idDocuments: true }, '2026-11-25')).toBe(
      'ID document · return or destroy',
    )
    expect(
      lostItemStatusWords({ ...item, status: 'returned', closedOn: '2026-11-24' }, '2026-11-25'),
    ).toBe('Returned 24 Nov')
    expect(
      lostItemStatusWords(
        { ...item, status: 'disposed', closedOn: '2026-12-02', disposal: 'destroyed' },
        '2026-12-03',
      ),
    ).toBe('Destroyed 2 Dec')
  })

  it('disposes only when due, or ID documents destroyed at any time', () => {
    expect(disposalsFor(item, '2026-11-25')).toEqual([])
    expect(disposalsFor(item, '2027-02-23')).toEqual(['disposed', 'destroyed'])
    expect(disposalsFor({ ...item, idDocuments: true }, '2026-11-25')).toEqual(['destroyed'])
    expect(disposalsFor({ ...item, status: 'returned' }, '2027-03-01')).toEqual([])
  })

  it('needs a room or a place, not both', () => {
    const base = {
      idempotencyKey: '019a0000-0000-7000-8000-000000000000',
      propertyId: '019a0000-0000-7000-8000-000000000001',
      description: 'Silver wristwatch',
      storage: 'Housekeeping office',
      occurredAt: '2026-11-25T09:40:00.000Z',
    }
    expect(logLostItemInputSchema.safeParse({ ...base, place: 'Lobby' }).success).toBe(true)
    expect(logLostItemInputSchema.safeParse(base).success).toBe(false)
    expect(
      logLostItemInputSchema.safeParse({
        ...base,
        place: 'Lobby',
        roomId: '019a0000-0000-7000-8000-000000000002',
      }).success,
    ).toBe(false)
  })
})
