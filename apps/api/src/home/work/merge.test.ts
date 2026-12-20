import { describe, expect, it } from 'vitest'
import { mergeParts } from './merge.ts'

describe('mergeParts (All hotels)', () => {
  it('adds counts, joins lists, keeps the earliest time and the oldest age', () => {
    const merged = mergeParts([
      {
        openBills: 2,
        oldestTicketAt: '2026-11-25T19:40:00.000Z',
        oldestPaymentDays: 3,
        outlets: [{ name: 'Calabash' }],
        nested: { late: 1, absent: null as number | null },
      },
      null,
      {
        openBills: 3,
        oldestTicketAt: '2026-11-25T19:10:00.000Z',
        oldestPaymentDays: 1,
        outlets: [{ name: 'Lagoon bar' }],
        nested: { late: 2, absent: 4 as number | null },
      },
    ])
    expect(merged).toEqual({
      openBills: 5,
      oldestTicketAt: '2026-11-25T19:10:00.000Z',
      oldestPaymentDays: 3,
      outlets: [{ name: 'Calabash' }, { name: 'Lagoon bar' }],
      nested: { late: 3, absent: 4 },
    })
  })

  it('is null when no hotel can show the part', () => {
    expect(mergeParts([null, null])).toBeNull()
  })
})
