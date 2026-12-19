import { describe, expect, it } from 'vitest'
import {
  approvedWords,
  changeGroups,
  changesTitle,
  deductionLine,
  heldWords,
  shareLine,
} from './format'

describe('payroll words', () => {
  it('says who approved, the owner in her own words', () => {
    const run = { approvedByName: 'Adaeze Okafor', selfApproved: true }
    expect(approvedWords(run, true)).toBe('Approved by you (owner)')
    expect(approvedWords(run, false)).toBe('Self-approved by Adaeze Okafor (owner)')
    expect(approvedWords({ approvedByName: 'Kunle Ade', selfApproved: false }, false)).toBe(
      'Approved by Kunle Ade',
    )
    expect(approvedWords({ approvedByName: null, selfApproved: false }, true)).toBeNull()
  })

  it('names the held pay, or nothing when everyone has a bank', () => {
    expect(heldWords({ count: 0, amount: '0.00' })).toBeNull()
    expect(heldWords({ count: 1, amount: '133333.33' })).toBe(
      "1 person isn't on the bank schedule (missing bank details or nothing to pay): ₦133,333.33 held.",
    )
    expect(heldWords({ count: 2, amount: '200000.00' })).toMatch(/^2 people aren't on the bank/)
  })

  it('lists only the changes there are, under the previous month', () => {
    const groups = changeGroups({
      since: '2026-10',
      joined: [{ employeeId: 'a', name: 'Esther Bassey', words: 'Started 3 Nov 2026' }],
      left: [],
      payChanged: [],
      bankChanged: [],
      missingBank: [],
    })
    expect(groups.map((g) => g.title)).toEqual(['Joined'])
    expect(changesTitle('2026-10')).toBe('What changed since October')
    expect(changesTitle(null)).toBe('Before the first run')
  })

  it('reads the deductions, other deductions only when there are some', () => {
    const line = { paye: '22557.50', pension: '19200.00', nhf: '3750.00', otherDeductions: '0.00' }
    expect(deductionLine(line)).toBe('PAYE ₦22,557.50 · Pension ₦19,200.00 · NHF ₦3,750.00')
    expect(deductionLine({ ...line, otherDeductions: '5000.00' })).toContain('Other ₦5,000.00')
  })
})

describe('service charge words', () => {
  it('reads days worked, points and the share, or nothing for a salaried non-sharer', () => {
    const base = { daysWorked: 18, serviceChargeShare: '14218.16', serviceChargeNoPool: false }
    expect(shareLine({ ...base, daysFrom: 'attendance', serviceChargePoints: '2.0' })).toBe(
      '18 days worked · from attendance · 2 points · Service charge ₦14,218.16',
    )
    expect(
      shareLine({ ...base, daysWorked: 1, daysFrom: 'typed', serviceChargePoints: null }),
    ).toBe('1 day worked · typed')
    expect(
      shareLine({
        daysWorked: null,
        daysFrom: null,
        serviceChargePoints: null,
        serviceChargeShare: '0.00',
        serviceChargeNoPool: false,
      }),
    ).toBeNull()
    expect(
      shareLine({
        ...base,
        daysFrom: 'typed',
        serviceChargePoints: '1.0',
        serviceChargeShare: '0.00',
        serviceChargeNoPool: true,
      }),
    ).toBe('18 days worked · typed · 1 point · No pool')
  })
})
