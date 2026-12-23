// Fix brief D44: which open invoices a bank narration names, and the order the suggestion pays them.
import { describe, expect, it } from 'vitest'
import { namedInNarration, openInvoicesFor } from './allocate.ts'
import type { CompanyLedger } from './balances.ts'

const invoice = (id: string, numberText: string, kind: 'stay' | 'opening' = 'stay') => ({
  id,
  kind,
  numberText,
})

describe('invoices named in a bank narration', () => {
  const invoices = [
    invoice('a', 'KHL-000118'),
    invoice('b', 'KHL-000120'),
    invoice('c', 'KHL-000121'),
    invoice('o', 'VI/2610/0214', 'opening'),
  ]

  it('finds two invoices named in one narration, with or without the hyphen', () => {
    const named = namedInNarration('ACME ENERGY PYT KHL-000118 & KHL000120 NOV', invoices)
    expect([...named].sort()).toEqual(['a', 'b'])
  })

  it('never matches part of a longer number, or an opening balance’s old number', () => {
    expect(namedInNarration('PYT KHL-0001180 KHL-00012', invoices).size).toBe(0)
    expect(namedInNarration('ACME PYT VI/2610/0214', invoices).size).toBe(0)
    expect(namedInNarration(null, invoices).size).toBe(0)
  })
})

describe('the suggestion with two named invoices', () => {
  it('pays both named invoices first, oldest of them first, then the rest oldest first', async () => {
    const row = (id: string, numberText: string, issueDate: string, number: number) => ({
      id,
      entityId: 'e',
      propertyId: null,
      accountId: 'acc',
      kind: 'stay' as const,
      number,
      numberText,
      legacyNumber: null,
      issueDate,
      dueDate: issueDate,
      amount: '100000.00',
      status: 'issued' as const,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    })
    const ledger = {
      entityId: 'e',
      invoices: [
        row('old', 'KHL-000110', '2026-10-01', 110),
        row('mid', 'KHL-000118', '2026-11-01', 118),
        row('new', 'KHL-000120', '2026-12-01', 120),
      ],
      receipts: [],
      allocations: [],
      wht: [],
      creditNotes: [],
      allocation: {
        open: new Map([
          ['old', '100000.00'],
          ['mid', '100000.00'],
          ['new', '100000.00'],
        ]),
      },
    } as unknown as CompanyLedger
    // No hotel names to read (no propertyId), so no database is needed.
    const rows = await openInvoicesFor({} as never, ledger, {
      ref: null,
      amount: '250000.00',
      narration: 'ACME PYT KHL-000120 KHL-000118',
    })
    expect(rows.map((r) => [r.label, r.suggested, r.named])).toEqual([
      ['KHL-000110', '50000.00', false],
      ['KHL-000118', '100000.00', true],
      ['KHL-000120', '100000.00', true],
    ])
  })
})
