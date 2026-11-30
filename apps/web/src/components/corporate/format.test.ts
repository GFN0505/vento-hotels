import { creditStatus, creditUsedPercent } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  ageingShares,
  appliedLine,
  balanceWords,
  CREDIT_TONES,
  creditNote,
  factsLine,
  invoiceBadge,
  leftWords,
  METER_FILL,
  owesLine,
  periodWords,
  statementDefaults,
  usedOf,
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
    credit: '0.00',
    applied: [{ label: 'Opening balance 12 Oct 2026', amount: '540000.00', open: '1720000.00' }],
  }

  it('says what the account owes, after this, and what it pays oldest first', () => {
    expect(owesLine(preview)).toBe(
      'Acme Energy Ltd owes Kora Hospitality Ltd ₦4,420,000.00 · after this ₦3,880,000.00',
    )
    expect(appliedLine(preview.applied[0] ?? { label: '', amount: '0', open: '0' })).toBe(
      'Opening balance 12 Oct 2026 · ₦540,000.00 of ₦1,720,000.00 open',
    )
    expect(creditNote(preview)).toBeNull()
  })

  it('keeps money beyond what is owed as credit on the account', () => {
    const over = { ...preview, owes: '340000.00', after: '-200000.00', credit: '200000.00' }
    expect(owesLine(over)).toBe(
      'Acme Energy Ltd owes Kora Hospitality Ltd ₦340,000.00 · after this Credit ₦200,000.00',
    )
    expect(creditNote(over)).toBe('₦200,000.00 more than owed stays as credit on the account.')
  })
})
