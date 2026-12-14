import { describe, expect, it } from 'vitest'
import {
  ageingBuckets,
  allocationTotals,
  amountInWords,
  applyOldestFirst,
  applyPayment,
  daysPastTerms,
  formatCreditNoteNumber,
  formatInvoiceNumber,
  invoicePrefixSchema,
  invoiceStatus,
  proportionalLines,
  suggestInvoicePrefix,
} from './city-ledger.ts'
import { addDays } from './dates.ts'
import { dec, toAmount } from './money.ts'

const D = '2026-11-25'

describe('invoice numbers', () => {
  it('formats per company with six digits', () => {
    expect(formatInvoiceNumber('KHL', 119)).toBe('KHL-000119')
    expect(formatInvoiceNumber('KPH', 1)).toBe('KPH-000001')
  })

  it('suggests a prefix from the company name', () => {
    expect(suggestInvoicePrefix('Kora Hospitality Ltd')).toBe('KHL')
    expect(suggestInvoicePrefix('Kora Hotels Abuja Ltd')).toBe('KHA')
    expect(suggestInvoicePrefix('Kora PH Ltd')).toBe('KPH')
    expect(suggestInvoicePrefix('Zenvest')).toBe('ZEN')
    expect(invoicePrefixSchema.safeParse(suggestInvoicePrefix('Zenvest')).success).toBe(true)
  })

  it('takes 2 to 5 capitals', () => {
    expect(invoicePrefixSchema.parse('khl')).toBe('KHL')
    expect(invoicePrefixSchema.safeParse('K').success).toBe(false)
    expect(invoicePrefixSchema.safeParse('KHLABC').success).toBe(false)
    expect(invoicePrefixSchema.safeParse('KH1').success).toBe(false)
  })
})

describe('oldest first', () => {
  const seed = [
    { id: 'o1', issueDate: addDays(D, -44), order: 'a', amount: '3720000.00' },
    { id: 'o2', issueDate: addDays(D, -23), order: 'b', amount: '2160000.00' },
    { id: 'i118', issueDate: addDays(D, -6), order: 'KHL-000118', amount: '540000.00' },
  ]

  it("gives the seed's Acme figures", () => {
    const result = applyOldestFirst(seed, [
      { id: 'r1', receivedOn: addDays(D, -2), order: 'r1', amount: '2000000.00' },
    ])
    expect(result.balance).toBe('4420000.00')
    expect(result.open.get('o1')).toBe('1720000.00')
    expect(result.open.get('o2')).toBe('2160000.00')
    expect(result.byReceipt.get('r1')).toEqual([{ invoiceId: 'o1', amount: '2000000.00' }])
    const items = seed.map((i) => ({
      issueDate: i.issueDate,
      dueDate: addDays(i.issueDate, 30),
      open: result.open.get(i.id) ?? '0',
    }))
    const ageing = ageingBuckets(items, D)
    expect(ageing).toMatchObject({
      d0_30: '2700000.00',
      d31_60: '1720000.00',
      d61_90: '0.00',
      d90: '0.00',
      pastTerms: '1720000.00',
      total: '4420000.00',
    })
  })

  it('previews a new payment oldest first, with credit beyond the balance', () => {
    const preview = applyPayment(
      [{ ...seed[0], open: '540000.00' } as never, { ...seed[1], open: '100000.00' } as never],
      '840000.00',
    )
    expect(preview.applied).toEqual([
      { invoiceId: 'o1', amount: '540000.00', open: '540000.00' },
      { invoiceId: 'o2', amount: '100000.00', open: '100000.00' },
    ])
    expect(preview.credit).toBe('200000.00')
  })

  it('keeps buckets summing to the balance over random invoices and receipts', () => {
    let seedValue = 7
    const rand = (n: number) => {
      seedValue = (seedValue * 48271) % 2147483647
      return seedValue % n
    }
    for (let round = 0; round < 300; round++) {
      const invoices = Array.from({ length: 1 + rand(8) }, (_, i) => ({
        id: `i${i}`,
        issueDate: addDays(D, -rand(200)),
        order: String(i).padStart(3, '0'),
        amount: toAmount(dec(String(1 + rand(5_000_000))).dividedBy(100)),
      }))
      const receipts = Array.from({ length: rand(6) }, (_, i) => ({
        id: `r${i}`,
        receivedOn: addDays(D, -rand(100)),
        order: String(i),
        amount: toAmount(dec(String(1 + rand(9_000_000))).dividedBy(100)),
      }))
      const result = applyOldestFirst(invoices, receipts)
      for (const invoice of invoices) {
        const open = dec(result.open.get(invoice.id) ?? '0')
        expect(open.greaterThanOrEqualTo(0)).toBe(true)
        expect(open.lessThanOrEqualTo(invoice.amount)).toBe(true)
      }
      const ageing = ageingBuckets(
        invoices.map((i) => ({
          issueDate: i.issueDate,
          dueDate: addDays(i.issueDate, 30),
          open: result.open.get(i.id) ?? '0',
        })),
        D,
        result.credit,
      )
      expect(ageing.total).toBe(result.balance)
      // Credit only when every invoice is paid.
      if (dec(result.credit).greaterThan(0)) {
        for (const value of result.open.values()) expect(value).toBe('0.00')
      }
    }
  })
})

describe('status and terms', () => {
  it('reads open, part paid, paid and void', () => {
    expect(invoiceStatus({ amount: '10.00', open: '10.00', voided: false })).toBe('open')
    expect(invoiceStatus({ amount: '10.00', open: '4.00', voided: false })).toBe('part_paid')
    expect(invoiceStatus({ amount: '10.00', open: '0.00', voided: false })).toBe('paid')
    expect(invoiceStatus({ amount: '10.00', open: '10.00', voided: true })).toBe('void')
    expect(daysPastTerms({ dueDate: addDays(D, -15), open: '1.00' }, D)).toBe(15)
    expect(daysPastTerms({ dueDate: addDays(D, 1), open: '1.00' }, D)).toBe(0)
  })
})

describe('amount in words', () => {
  it('writes naira and kobo in British English', () => {
    expect(amountInWords('390000.00')).toBe('Three hundred and ninety thousand naira only')
    expect(amountInWords('1720000.00')).toBe(
      'One million, seven hundred and twenty thousand naira only',
    )
    expect(amountInWords('1000050.00')).toBe('One million and fifty naira only')
    expect(amountInWords('4500.50')).toBe('Four thousand, five hundred naira and fifty kobo only')
    expect(amountInWords('999999999999.99')).toBe(
      'Nine hundred and ninety-nine billion, nine hundred and ninety-nine million, nine hundred and ninety-nine thousand, nine hundred and ninety-nine naira and ninety-nine kobo only',
    )
    expect(amountInWords('0.05')).toBe('Zero naira and five kobo only')
  })
})

// Stage 5 brick 3.
describe('credit notes and allocation', () => {
  it('numbers credit notes per company with their own sequence', () => {
    expect(formatCreditNoteNumber('KHL', 1)).toBe('KHL-CN-000001')
    expect(formatCreditNoteNumber('KPH', 120)).toBe('KPH-CN-000120')
  })

  it('splits an amount over the lines in proportion, the remainder on the largest, adding up', () => {
    const lines = [
      { name: 'Room', amount: '279069.77' },
      { name: 'Service charge', amount: '27906.98' },
      { name: 'VAT', amount: '20930.23' },
      { name: 'Consumption tax', amount: '13953.49' },
    ]
    const total = '341860.47'
    for (const amount of ['73500.00', '0.01', '100000.00', total]) {
      const out = proportionalLines(lines, amount, total)
      const sum = out.reduce((acc, l) => acc.plus(l.amount), dec('0'))
      expect(toAmount(sum)).toBe(amount)
    }
    const whole = proportionalLines(lines, total, total)
    expect(whole.map((l) => l.amount)).toEqual(lines.map((l) => l.amount))
    // A cent goes to the largest line, never lost.
    expect(proportionalLines(lines, '0.01', total)).toEqual([{ name: 'Room', amount: '0.01' }])
    expect(proportionalLines(lines, '10.00', '0.00')).toEqual([])
  })

  it('credits a whole invoice short of its charges (paid in part first) in proportion, exactly', () => {
    // Charges ₦230,000.00 gross; the guest paid ₦80,000.00 before the rest went to the city ledger,
    // so the invoice is ₦150,000.00. Crediting all of it reverses 150/230 of each line: the lines
    // add up to the invoice, and the part the guest paid stays as revenue.
    const lines = [
      { name: 'Room', amount: '172000.00' },
      { name: 'VAT 7.5%', amount: '12900.00' },
      { name: 'Consumption tax 5%', amount: '8600.00' },
      { name: 'Service charge', amount: '36500.00' },
    ]
    const out = proportionalLines(lines, '150000.00', '230000.00')
    const sum = out.reduce((acc, l) => acc.plus(l.amount), dec('0'))
    expect(toAmount(sum)).toBe('150000.00')
    expect(out.map((l) => l.amount)).toEqual(['112173.91', '8413.04', '5608.70', '23804.35'])
  })

  it('totals an Allocate panel: allocated, unallocated and over', () => {
    expect(allocationTotals('2260000.00', [{ amount: '1720000' }, { amount: '540000' }])).toEqual({
      allocated: '2260000.00',
      unallocated: '0.00',
      over: false,
    })
    expect(allocationTotals('1000.00', [{ amount: '' }, { amount: '400' }])).toMatchObject({
      unallocated: '600.00',
      over: false,
    })
    expect(allocationTotals('1000.00', [{ amount: '1000.01' }]).over).toBe(true)
  })
})
