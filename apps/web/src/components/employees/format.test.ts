// Employees' words (spec: stage-5-employees.md, "UI copy").
import type { EmployeeDetail } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { bankLine, engagementLine, monthlyTotal, onFileLine, statusOf } from './format'

const base = {
  engagement: 'salaried',
  bankMasked: { bankName: 'GTBank', last4: '2210' },
  pay: null,
} as unknown as EmployeeDetail

describe('employee words', () => {
  it('masks the bank without pay rights and says when it is missing', () => {
    expect(bankLine(base)).toBe('GTBank ••••2210')
    expect(bankLine({ ...base, bankMasked: null })).toBe('Missing bank details')
    const full = {
      ...base,
      pay: { bank: { bankName: 'GTBank', last4: '2210', accountName: 'Peter Eko' } },
    } as unknown as EmployeeDetail
    // Masked for pay readers too (D54) until Show answers with the whole number.
    expect(bankLine(full)).toBe('GTBank · ••••2210 · Peter Eko')
    expect(bankLine(full, '9900012210')).toBe('GTBank · 9900012210 · Peter Eko')
  })

  it('reads casual pay, statutory numbers and the monthly total', () => {
    const casual = {
      ...base,
      engagement: 'casual',
      pay: { dailyRate: '6000.00', components: [] },
    } as unknown as EmployeeDetail
    expect(engagementLine(casual)).toBe('Casual · ₦6,000.00 a day')
    expect(engagementLine({ ...casual, pay: null })).toBe('Casual')
    expect(onFileLine(null, true, false)).toBe('On file · Hidden')
    expect(onFileLine('PEN100012345678', true, true)).toBe('PEN100012345678')
    const salaried = {
      ...base,
      pay: { components: [{ amount: '95000.00' }, { amount: '38000.50' }, { amount: '0.25' }] },
    } as unknown as EmployeeDetail
    expect(monthlyTotal(salaried)).toBe('₦133,000.75')
    expect(statusOf({ status: 'left', leftOn: '2026-11-30', archived: false }).label).toBe(
      'Left on 30 Nov 2026',
    )
  })
})
