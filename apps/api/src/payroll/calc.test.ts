// The month's pay arithmetic (spec: "Deductions", "Money"): PAYE on the cumulative method with the
// bands scaled to the months covered, band edges and the top band, pension, NHF, NSITF and ITF with
// each line naming its rule, proration, the hotel split, and net. The rates here are the seeded
// defaults (To verify until someone checks them), passed in as rules, never read from code.
import { dec, type PayrollRuleValues } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  bandTax,
  daysEmployed,
  type Earlier,
  type PayRules,
  splitByHotel,
  workOut,
} from './calc.ts'

const BANDS: PayrollRuleValues['paye_bands']['bands'] = [
  { upTo: '800000.00', ratePercent: '0' },
  { upTo: '3000000.00', ratePercent: '15' },
  { upTo: '12000000.00', ratePercent: '18' },
  { upTo: '25000000.00', ratePercent: '21' },
  { upTo: '50000000.00', ratePercent: '23' },
  { upTo: null, ratePercent: '25' },
]

const rule = <T>(id: string, values: T) => ({
  id,
  effectiveFrom: '2026-01-01',
  state: null,
  values,
})

const RULES: PayRules = {
  bands: rule('00000000-0000-7000-8000-000000000001', { bands: BANDS }),
  reliefs: rule('00000000-0000-7000-8000-000000000002', {
    rentPercent: '20',
    rentCap: '500000.00',
    pensionDeductible: true,
    nhfDeductible: true,
  }),
  pension: rule('00000000-0000-7000-8000-000000000003', {
    employeePercent: '8',
    employerPercent: '10',
  }),
  nhf: rule('00000000-0000-7000-8000-000000000004', { employeePercent: '2.5' }),
  nsitf: rule('00000000-0000-7000-8000-000000000005', { employerPercent: '1' }),
  itf: rule('00000000-0000-7000-8000-000000000006', {
    employerPercent: '1',
    minEmployees: 5,
    minTurnover: '50000000.00',
  }),
}

const NONE: Earlier = { gross: '0', taxable: '0', paye: '0', pension: '0', nhf: '0', months: 0 }
const GRACE = [
  { name: 'Basic', amount: '150000.00', taxable: true, pensionable: true },
  { name: 'Housing', amount: '60000.00', taxable: true, pensionable: true },
  { name: 'Transport', amount: '30000.00', taxable: true, pensionable: true },
]

describe('workOut', () => {
  it('works out a first month: PAYE on the scaled bands, pension, NHF, NSITF, ITF and net', () => {
    const w = workOut({
      days: 30,
      daysInMonth: 30,
      components: GRACE,
      adjustments: [],
      rules: RULES,
      earlier: NONE,
    })
    expect(w.gross).toBe('240000.00')
    expect(w.pension).toBe('19200.00')
    expect(w.pensionEmployer).toBe('24000.00')
    expect(w.nhf).toBe('3750.00')
    // (240,000 − 19,200 − 3,750) less ₦800,000/12 at 0%, the rest at 15%: one twelfth of the
    // annual 15% × (2,604,600 − 800,000).
    expect(w.paye).toBe('22557.50')
    expect(w.nsitf).toBe('2400.00')
    expect(w.itf).toBe('2400.00')
    expect(w.net).toBe('194492.50')
    expect(w.deductions.map((d) => [d.code, d.ratePercent, d.ruleId])).toEqual([
      ['paye', null, RULES.bands.id],
      ['pension', '8', RULES.pension.id],
      ['nhf', '2.5', RULES.nhf.id],
      ['pension_employer', '10', RULES.pension.id],
      ['nsitf', '1', RULES.nsitf.id],
      ['itf', '1', RULES.itf?.id],
    ])
    expect(w.ytd).toEqual({ gross: '240000.00', paye: '22557.50', pension: '19200.00' })
  })

  it('works PAYE cumulatively with year to date brought in', () => {
    // January to October from the old system: no NHF in it, so November catches up that relief.
    const w = workOut({
      days: 30,
      daysInMonth: 30,
      components: GRACE,
      adjustments: [],
      rules: RULES,
      earlier: {
        gross: '2400000.00',
        taxable: '2400000.00',
        paye: '225575.00',
        pension: '192000.00',
        nhf: '0',
        months: 10,
      },
    })
    // 15% × (2,425,050 − 800,000 × 11/12) − 225,575.
    expect(w.paye).toBe('28182.50')
    expect(w.ytd).toEqual({ gross: '2640000.00', paye: '253757.50', pension: '211200.00' })
  })

  it('never takes PAYE below ₦0.00 when more was deducted before', () => {
    const w = workOut({
      days: 30,
      daysInMonth: 30,
      components: GRACE,
      adjustments: [],
      rules: RULES,
      earlier: { ...NONE, taxable: '0', paye: '500000.00', months: 3 },
    })
    expect(w.paye).toBe('0.00')
  })

  it('prorates a joiner by calendar days, each component rounded once', () => {
    const w = workOut({
      days: 20,
      daysInMonth: 30,
      components: [{ name: 'Basic', amount: '200000.00', taxable: true, pensionable: true }],
      adjustments: [],
      rules: { ...RULES, itf: null },
      earlier: NONE,
    })
    expect(w.gross).toBe('133333.33')
    expect(w.itf).toBe('0.00')
    expect(w.deductions.some((d) => d.code === 'itf')).toBe(false)
  })

  it('adds one-off lines: a taxable addition is taxed, a deduction comes off net only', () => {
    const base = { days: 30, daysInMonth: 30, components: GRACE, rules: RULES, earlier: NONE }
    const plain = workOut({ ...base, adjustments: [] })
    const w = workOut({
      ...base,
      adjustments: [
        { kind: 'addition', amount: '10000.00', taxable: true },
        { kind: 'addition', amount: '5000.00', taxable: false },
        { kind: 'deduction', amount: '2500.00', taxable: false },
      ],
    })
    expect(w.additions).toBe('15000.00')
    expect(w.otherDeductions).toBe('2500.00')
    expect(w.taxable).toBe('250000.00')
    // 15% of the taxable ₦10,000 more.
    expect(dec(w.paye).minus(plain.paye).toFixed(2)).toBe('1500.00')
    expect(w.net).toBe(
      dec(w.gross)
        .plus('15000')
        .minus(w.paye)
        .minus(w.pension)
        .minus(w.nhf)
        .minus('2500')
        .toFixed(2),
    )
  })

  it('lets net go below zero for the caller to refuse', () => {
    const w = workOut({
      days: 30,
      daysInMonth: 30,
      components: GRACE,
      adjustments: [{ kind: 'deduction', amount: '999999.00', taxable: false }],
      rules: RULES,
      earlier: NONE,
    })
    expect(dec(w.net).lessThan(0)).toBe(true)
  })
})

describe('bandTax', () => {
  it('charges nothing up to the 0% band and rounds once above it', () => {
    expect(bandTax(dec('800000'), BANDS, 12).toFixed(2)).toBe('0.00')
    expect(bandTax(dec('800000.01'), BANDS, 12).toDecimalPlaces(2).toFixed(2)).toBe('0.00')
    expect(bandTax(dec('3000000'), BANDS, 12).toFixed(2)).toBe('330000.00')
    expect(bandTax(dec('3000001'), BANDS, 12).toFixed(2)).toBe('330000.18')
  })

  it('reaches the top band', () => {
    // 15% × 2.2m + 18% × 9m + 21% × 13m + 23% × 25m + 25% × 10m.
    expect(bandTax(dec('60000000'), BANDS, 12).toFixed(2)).toBe('12930000.00')
  })

  it('scales each band to the months covered', () => {
    expect(bandTax(dec('66666.67'), BANDS, 1).toDecimalPlaces(2).toFixed(2)).toBe('0.00')
    expect(bandTax(dec('250000'), BANDS, 1).toFixed(2)).toBe('27500.00')
  })
})

describe('daysEmployed and splitByHotel', () => {
  const nov = { first: '2026-11-01', last: '2026-11-30' }
  it('counts a joiner and a leaver by calendar days', () => {
    expect(daysEmployed(nov, { startDate: '2026-11-11', leftOn: null })).toBe(20)
    expect(daysEmployed(nov, { startDate: '2024-01-01', leftOn: '2026-11-20' })).toBe(20)
    expect(daysEmployed(nov, { startDate: '2024-01-01', leftOn: null })).toBe(30)
    expect(daysEmployed(nov, { startDate: '2026-12-01', leftOn: null })).toBe(0)
  })
  it('splits equally with the remainder to the first hotel', () => {
    expect(splitByHotel('100.01', ['a', 'b'])).toEqual([
      ['a', '50.01'],
      ['b', '50.00'],
    ])
    expect(splitByHotel('100.00', ['a', 'b', 'c'])).toEqual([
      ['a', '33.34'],
      ['b', '33.33'],
      ['c', '33.33'],
    ])
  })
})
