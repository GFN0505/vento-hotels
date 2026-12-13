import type { ExceptionItem, OwnerReport } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { amountOf, metaOf, noReportOf, subtitleOf } from './model'

const item = (extra: Partial<ExceptionItem>): ExceptionItem => ({
  id: '01a22f7d-0000-7000-8000-000000000001',
  title: 'Room 204 · Laundry',
  by: 'Tunde Bello',
  approvedBy: null,
  reason: null,
  amount: null,
  currency: 'NGN',
  sign: null,
  at: null,
  reservationId: null,
  opens: null,
  ...extra,
})

const report = (extra: Partial<OwnerReport>): OwnerReport => ({
  hotel: {
    id: '01a22f7d-0000-7000-8000-000000000002',
    name: 'Kora Lekki',
    entityName: 'Kora Hospitality Ltd',
    businessDate: '2026-11-26',
    timeZone: 'Africa/Lagos',
  },
  date: '2026-11-25',
  lastClosed: '2026-11-25',
  state: 'closed',
  close: { closedAt: '2026-11-26T00:01:00Z', closedByName: 'Ibrahim Musa' },
  figures: null,
  groups: [],
  exceptions: 0,
  followUps: [],
  company: null,
  ...extra,
})

describe('leakage words', () => {
  it('names who, why and the approver, in that order', () => {
    expect(metaOf(item({ reason: 'Posted to wrong room', approvedBy: 'Kunle Ade' }))).toBe(
      'Tunde Bello · Reason: Posted to wrong room · approved by Kunle Ade',
    )
    expect(metaOf(item({ by: null }))).toBe('')
  })

  it('shows variances as short or over, never as missing money', () => {
    expect(amountOf(item({ amount: '1000.00', sign: 'short' }))).toBe('₦1,000.00 short')
    expect(amountOf(item({ amount: '500.00', sign: 'over' }))).toBe('₦500.00 over')
    expect(amountOf(item({ amount: '8000.00' }))).toBe('₦8,000.00')
    expect(amountOf(item({}))).toBeNull()
  })

  it('says when the day closed and by whom, in the hotel’s time', () => {
    expect(subtitleOf(report({}))).toBe(
      "Owner's daily report · 25 Nov 2026 · closed 01:01 by Ibrahim Musa",
    )
  })

  it('explains a date with no report', () => {
    expect(noReportOf(report({ state: 'open', date: '2026-11-26' }))).toBe(
      '26 Nov 2026 is still open. Its report comes after night audit.',
    )
    expect(noReportOf(report({ state: 'none', date: '2026-11-10' }))).toBe(
      'No day close for 10 Nov 2026 at Kora Lekki.',
    )
    expect(noReportOf(report({ state: 'never', date: null }))).toBe(
      'No day close at Kora Lekki yet. The report comes after its first night audit.',
    )
  })
})
