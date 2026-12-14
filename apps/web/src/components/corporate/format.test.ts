import { creditStatus, creditUsedPercent, type OpenInvoice } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { rowsFrom } from './allocation-rows'
import {
  ageingShares,
  allocatedLine,
  balanceWords,
  CREDIT_TONES,
  cleanAmount,
  creditNoteWords,
  factsLine,
  invoiceBadge,
  leftWords,
  METER_FILL,
  owesLine,
  periodWords,
  statementDefaults,
  usedOf,
  whtWords,
} from './format'

describe('the credit meter', () => {
  it('turns amber at 80% of the limit and rose over it, with words for each', () => {
    expect(creditStatus('11999999.99', '15000000.00')).toBe('within')
    expect(creditStatus('12000000.00', '15000000.00')).toBe('near')
    expect(creditStatus('15000000.01', '15000000.00')).toBe('over')
    expect(creditStatus('0.00', '0.00')).toBe('rates_only')
    expect(METER_FILL.within).toBe('bg-pri')
    expect(METER_FILL.near).toBe('bg-am-dot')
    expect(METER_FILL.over).toBe('bg-ro-dot')
    expect(CREDIT_TONES.over).toBe('rose')
    expect(creditUsedPercent('13450000.00', '10000000.00')).toBe(100)
  })

  it('says what is used and what is left, or over', () => {
    const credit = { status: 'over' as const, exposure: '13450000.00', limit: '10000000.00' }
    expect(usedOf(credit)).toBe('₦13,450,000.00 of ₦10,000,000.00')
    expect(leftWords({ status: 'within', left: '10580000.00' })).toBe('₦10,580,000.00 left')
    expect(leftWords({ status: 'over', left: '-310000.00' })).toBe('₦310,000.00 over')
    expect(usedOf({ status: 'within', exposure: null, limit: '15000000.00' })).toBeNull()
    expect(leftWords({ status: 'rates_only', left: '0.00' })).toBeNull()
  })
})

describe('the account page', () => {
  it('writes the facts line as the spec does', () => {
    expect(
      factsLine({
        tin: '10293847-0001',
        rcNumber: 'RC 845512',
        paymentTermsDays: 30,
        paysFor: 'room_nights',
      }),
    ).toBe('TIN 10293847-0001 · RC 845512 · 30-day terms · Pays for room nights')
    expect(factsLine({ tin: null, rcNumber: null, paymentTermsDays: 0, paysFor: 'nothing' })).toBe(
      '0-day terms · Rates only',
    )
  })

  it('marks invoices past their terms rose with the days', () => {
    expect(invoiceBadge({ status: 'open', pastTermsDays: 15 })).toEqual({
      tone: 'rose',
      label: '15 days past terms',
    })
    expect(invoiceBadge({ status: 'part_paid', pastTermsDays: 0 }).label).toBe('Part paid')
    expect(invoiceBadge({ status: 'paid', pastTermsDays: 0 }).tone).toBe('emerald')
    expect(invoiceBadge({ status: 'void', pastTermsDays: 9 })).toEqual({
      tone: 'slate',
      label: 'Void',
    })
  })

  it('starts a statement on the first of last month and ends on the business date', () => {
    expect(statementDefaults('2026-11-25')).toEqual({ from: '2026-10-01', to: '2026-11-25' })
    expect(statementDefaults('2027-01-04')).toEqual({ from: '2026-12-01', to: '2027-01-04' })
    expect(periodWords('2026-10-01', '2026-11-25')).toBe('1 Oct – 25 Nov 2026')
    expect(periodWords('2026-11-03', '2026-11-25')).toBe('3–25 Nov 2026')
  })

  it('splits the ageing bar by what is open, and shows credit as credit', () => {
    expect(
      ageingShares({ d0_30: '2700000.00', d31_60: '1720000.00', d61_90: '0.00', d90: '0.00' }),
    ).toEqual([61.1, 38.9, 0, 0])
    expect(ageingShares({ d0_30: '0.00', d31_60: '0.00', d61_90: '0.00', d90: '0.00' })).toEqual([
      0, 0, 0, 0,
    ])
    expect(balanceWords('-200000.00')).toBe('Credit ₦200,000.00')
  })
})

describe('the receive sheet', () => {
  const preview = {
    entityName: 'Kora Hospitality Ltd',
    accountName: 'Acme Energy Ltd',
    owes: '4420000.00',
    after: '3880000.00',
  }

  it('says what the account owes, and after this', () => {
    expect(owesLine(preview)).toBe(
      'Acme Energy Ltd owes Kora Hospitality Ltd ₦4,420,000.00 · after this ₦3,880,000.00',
    )
    expect(owesLine({ ...preview, owes: '340000.00', after: '-200000.00' })).toBe(
      'Acme Energy Ltd owes Kora Hospitality Ltd ₦340,000.00 · after this Credit ₦200,000.00',
    )
  })
})

describe('the Allocate panel', () => {
  it('takes typed amounts with commas, refusing what is not money', () => {
    expect(cleanAmount('1,720,000')).toBe('1720000')
    expect(cleanAmount(' ₦540,000.50 ')).toBe('540000.50')
    expect(cleanAmount('')).toBe('')
    expect(cleanAmount('12.345')).toBeNull()
    expect(cleanAmount('-5')).toBeNull()
  })

  it('totals Allocated and Unallocated exactly, or says what is over the receipt', () => {
    expect(allocatedLine('2260000.00', ['1,720,000', '540000.00'])).toBe(
      'Allocated ₦2,260,000.00 · Unallocated ₦0.00',
    )
    expect(allocatedLine('1000.00', ['0.10', '0.20', ''])).toBe(
      'Allocated ₦0.30 · Unallocated ₦999.70',
    )
    expect(allocatedLine('1000.00', ['1000.01'])).toBe(
      'Allocated ₦1,000.01 · ₦0.01 more than the receipt',
    )
    expect(allocatedLine('500.00', ['500.01'], 'credit note')).toBe(
      'Allocated ₦500.01 · ₦0.01 more than the credit note',
    )
  })

  it('says the WHT guard before saving: beside the payment, at most 10%', () => {
    const invoice = {
      id: 'i1',
      label: 'KHL-000118',
      issueDate: '2026-11-20',
      hotelName: null,
      open: '300000.00',
      current: '0.00',
      currentWht: null,
      suggested: '0.00',
    } as unknown as OpenInvoice
    const draft = (amount: string, whtAmount: string) => ({
      i1: { amount, wht: true, whtAmount, certificate: '', awaited: true },
    })
    expect(rowsFrom([invoice], draft('', '15000'))).toEqual({
      problem: "Allocate this payment's money to KHL-000118 to record WHT on it.",
    })
    expect(rowsFrom([invoice], draft('260000', '40000'))).toEqual({
      problem:
        'WHT on KHL-000118 can be at most 10% of what it settles. Check the remittance advice.',
    })
    expect(rowsFrom([invoice], draft('270000', '30000'))).toEqual({
      rows: [
        { invoiceId: 'i1', amount: '270000', wht: { amount: '30000', certificateNumber: null } },
      ],
    })
  })

  it('names WHT and credit notes as the spec writes them', () => {
    expect(whtWords({ amount: '75000.00', certificateNumber: null })).toBe(
      'WHT ₦75,000.00 · Awaited',
    )
    expect(
      creditNoteWords(
        {
          number: 'KHL-CN-000001',
          status: 'approved',
          reason: 'Rate correction',
          amount: '73500.00',
        },
        'KHL-000120',
      ),
    ).toBe('Credit note KHL-CN-000001 · against KHL-000120 · Rate correction')
  })
})
