import type { FinanceOverview } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  bankLine,
  changeLine,
  comparedLine,
  outShare,
  owedLine,
  oweLine,
  periodLine,
  profitLink,
  wholeNaira,
} from './model'

const SO_FAR: FinanceOverview['period'] = {
  month: '2026-12',
  from: '2026-12-01',
  to: '2026-12-13',
  wholeMonth: false,
  previous: { month: '2026-11', from: '2026-11-01', to: '2026-11-13' },
}
const IN_FULL: FinanceOverview['period'] = {
  month: '2026-11',
  from: '2026-11-01',
  to: '2026-11-30',
  wholeMonth: true,
  previous: { month: '2026-10', from: '2026-10-01', to: '2026-10-31' },
}

const VI = '0193a000-0000-7000-8000-000000000001'
const IKEJA = '0193a000-0000-7000-8000-000000000002'
const KHL = '0193a000-0000-7000-8000-0000000000a1'

function overview(patch: Partial<FinanceOverview>): FinanceOverview {
  return {
    propertyId: null,
    currency: 'NGN',
    hotels: [
      { id: VI, name: 'Kora Victoria Island', entityId: KHL },
      { id: IKEJA, name: 'Kora Ikeja GRA', entityId: KHL },
    ],
    companies: [{ id: KHL, name: 'Kora Hotels Ltd', wholeCompany: true }],
    period: SO_FAR,
    profitAndLoss: null,
    cash: null,
    owedToUs: null,
    weOwe: null,
    ...patch,
  }
}

describe('finance overview words', () => {
  it('names the period and what it is compared with', () => {
    expect(periodLine(SO_FAR)).toBe('December so far, to 13 Dec')
    expect(comparedLine(SO_FAR)).toBe('Compared with 1–13 Nov')
    expect(periodLine(IN_FULL)).toBe('November in full')
    expect(comparedLine(IN_FULL)).toBe('Compared with October')
  })

  it('shows whole naira on tiles, a loss with a true minus', () => {
    expect(wholeNaira('12480350.25')).toBe('₦12,480,350')
    expect(wholeNaira('12480350.50')).toBe('₦12,480,351')
    expect(wholeNaira('-1200000.00')).toBe('−₦1,200,000')
    expect(wholeNaira('0.00')).toBe('₦0')
  })

  it('says the change against last month in words', () => {
    expect(changeLine('5200000.00', '4000000.00', SO_FAR).words).toBe(
      '₦1.2M more than this time last month',
    )
    expect(changeLine('700000.00', '1000000.00', SO_FAR)).toEqual({
      direction: 'down',
      words: '₦300k less than this time last month',
    })
    expect(changeLine('10.00', '10.00', SO_FAR).words).toBe('Same as this time last month')
    expect(changeLine('10.00', '0.00', IN_FULL).words).toBe('₦10 more than October')
  })

  it('works out how much of the money in went out', () => {
    expect(outShare('1000000.00', '720000.00')).toBe(72)
    expect(outShare('1000000.00', '1180000.00')).toBe(118)
    expect(outShare('0.00', '50000.00')).toBeNull()
  })

  it("says what's owed both ways, and when nothing is", () => {
    expect(owedLine({ total: '0.00', overdue: '0.00' })).toBe('Nobody owes us anything')
    expect(owedLine({ total: '900000.00', overdue: '450000.00' })).toBe('₦450k overdue')
    const owe = { total: '0.00', dueThisWeek: '0.00', overdue: '0.00', today: '2026-12-14' }
    expect(oweLine(owe)).toBe("We don't owe any suppliers")
    expect(
      oweLine({ ...owe, total: '500000.00', dueThisWeek: '120000.00', overdue: '80000.00' }),
    ).toBe('₦120k due this week · ₦80k overdue')
  })

  it("names the company whose bank accounts are shown, or says they aren't available", () => {
    const one = { entityId: KHL, name: 'Kora Hotels Ltd', balance: '100.00' }
    expect(bankLine({ companies: [one], total: '100.00' })).toBe("Kora Hotels Ltd's bank accounts")
    expect(bankLine({ companies: [{ ...one, balance: null }], total: '0.00' })).toBe(
      'Not available for your hotels',
    )
  })

  it("opens one hotel's P&L, or the company's when every hotel of it is in view", () => {
    expect(profitLink(overview({ propertyId: VI }))).toEqual({
      report: 'profit_and_loss',
      search: { hotel: VI, date: '2026-12-01' },
    })
    expect(profitLink(overview({}))).toEqual({
      report: 'profit_and_loss',
      search: { hotel: VI, date: '2026-12-01', all: 'true' },
    })
    const partial = overview({
      companies: [{ id: KHL, name: 'Kora Hotels Ltd', wholeCompany: false }],
    })
    expect(profitLink(partial).search).toEqual({ date: '2026-12-01' })
  })
})
