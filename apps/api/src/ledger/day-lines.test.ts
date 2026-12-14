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
  wht: '0.00',
  creditNotes: [],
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

// Stage 5 brick 3: WHT and credit notes on the day journal.
describe('WHT and credit notes', () => {
  const books = {
    guestLedger: 'gl',
    suspense: 'suspense',
    accountFor: (item: Item) =>
      ({ charge_code: 'room', tax: 'vat', city_ledger: 'cl', wht_receivable: 'wht' })[
        item.kind as 'charge_code' | 'tax' | 'city_ledger' | 'wht_receivable'
      ] ?? null,
  }
  const quiet: DayInput = {
    ...day([]),
    outletBills: [],
    outletPayments: [],
  }

  it('moves WHT from the city ledger to WHT receivable', () => {
    const lines = toLines(dayEntries({ ...quiet, wht: '15000.00' }), books, HOTEL)
    expect(lines.find((l) => l.accountId === 'wht')).toMatchObject({ debit: '15000.00' })
    expect(lines.find((l) => l.accountId === 'cl')).toMatchObject({ credit: '15000.00' })
    expect(balance(lines)).toBe('0.00')
  })

  it('reverses a credit note’s revenue by department and its taxes, crediting the city ledger', () => {
    const lines = toLines(
      dayEntries({
        ...quiet,
        creditNotes: [
          {
            number: 'KHL-CN-000001',
            lines: [
              { kind: 'charge', code: 'room_night', department: 'rooms', amount: '68372.09' },
              { kind: 'tax', taxId: 'vat-id', name: 'VAT', amount: '5127.91' },
            ],
          },
        ],
      }),
      books,
      HOTEL,
    )
    expect(lines.find((l) => l.accountId === 'room')).toMatchObject({
      debit: '68372.09',
      department: 'rooms',
    })
    expect(lines.find((l) => l.accountId === 'vat')).toMatchObject({ debit: '5127.91' })
    expect(lines.find((l) => l.accountId === 'cl')).toMatchObject({
      credit: '73500.00',
      memo: 'Credit note KHL-CN-000001',
    })
    expect(balance(lines)).toBe('0.00')
  })

  it('sends WHT to Suspense, named, while WHT receivable is unmapped', () => {
    const unmapped = {
      ...books,
      accountFor: (item: Item) => (item.kind === 'city_ledger' ? 'cl' : null),
    }
    const lines = toLines(dayEntries({ ...quiet, wht: '15000.00' }), unmapped, HOTEL)
    expect(lines.find((l) => l.accountId === 'suspense')).toMatchObject({
      debit: '15000.00',
      unmappedKind: 'wht_receivable',
    })
  })
})
