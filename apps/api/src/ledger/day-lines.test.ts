// A closed day's lines without a database (spec: stage-5-ledger-posts.md, "Suspense"): a POS bill's
// tax goes to its tax's account by the id the bill kept; an older bill whose tax name matches no tax
// any more goes to Suspense named, with nothing to map behind it, and the lines still balance.
import { describe, expect, it } from 'vitest'
import { type DayInput, dayEntries, type Item, toLines } from './day-lines.ts'

const HOTEL = '0190a0a0-0000-7000-8000-000000000001'
const ACCOUNTS = {
  guestLedger: 'gl',
  suspense: 'suspense',
  food: 'food',
  cash: 'cash',
  vat: 'vat',
}
const resolver = {
  guestLedger: ACCOUNTS.guestLedger,
  suspense: ACCOUNTS.suspense,
  accountFor: (item: Item) =>
    item.kind === 'charge_code'
      ? ACCOUNTS.food
      : item.kind === 'payment_method'
        ? ACCOUNTS.cash
        : item.kind === 'tax' && item.key === 'vat-id'
          ? ACCOUNTS.vat
          : null,
}

const day = (lines: { taxId?: string; name: string; amount: string }[]): DayInput => ({
  propertyId: HOTEL,
  hotelName: 'Kora Victoria Island',
  charges: [],
  chargeTaxes: [],
  guestLedger: [],
  folioPayments: [],
  outletBills: [
    {
      number: 1,
      lines: [{ code: 'pos_food', total: '10750.00' }],
      taxes: { net: '10000.00', lines, rounding: '0.00' },
    },
  ],
  outletPayments: [
    {
      method: 'cash',
      direction: 'in',
      terminalId: null,
      bankAccountId: null,
      amount: '10750.00',
      invoices: [],
      outlet: true,
    },
  ],
  receipts: [],
  depositsHeld: '0.00',
  depositsBefore: '0.00',
  labels: new Map(),
  taxIdByName: new Map(),
})

const balance = (lines: ReturnType<typeof toLines>) =>
  lines.reduce((sum, l) => sum + Number(l.debit) - Number(l.credit), 0).toFixed(2)

describe("a POS bill's taxes", () => {
  it("post to the tax's account by the id the bill kept, even after a rename", () => {
    const lines = toLines(
      dayEntries(day([{ taxId: 'vat-id', name: 'Old VAT name', amount: '750.00' }])),
      resolver,
      HOTEL,
    )
    expect(lines.find((l) => l.accountId === ACCOUNTS.vat)?.credit).toBe('750.00')
    expect(lines.some((l) => l.accountId === ACCOUNTS.suspense)).toBe(false)
    expect(balance(lines)).toBe('0.00')
  })

  it('go to Suspense, named, with nothing to map, when no tax has that name any more', () => {
    const lines = toLines(
      dayEntries(day([{ name: 'Retired levy', amount: '750.00' }])),
      resolver,
      HOTEL,
    )
    const lost = lines.find((l) => l.accountId === ACCOUNTS.suspense)
    expect(lost).toMatchObject({
      memo: 'Tax not found: Retired levy · outlet bills',
      credit: '750.00',
      unmappedKind: null,
      unmappedKey: null,
    })
    expect(balance(lines)).toBe('0.00')
  })
})
