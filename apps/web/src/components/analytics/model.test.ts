import type { AnalyticsOverview } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  change,
  compactNaira,
  effectiveCompare,
  headerLine,
  keptLine,
  niceMax,
  noteLines,
  percent,
  share,
  wholePercent,
} from './model'

const NOV: AnalyticsOverview['comparison'] = {
  from: '2026-11-01',
  to: '2026-11-21',
  label: '1–21 Nov',
  short: 'Nov',
  hasFigures: true,
}

function overview(overrides: Partial<AnalyticsOverview> = {}): AnalyticsOverview {
  const none = { value: null, compared: null }
  return {
    propertyId: null,
    hasFigures: true,
    period: {
      key: 'this_month',
      from: '2026-12-01',
      to: '2026-12-21',
      label: 'December so far, to 21 Dec',
      hotelsBehind: [],
    },
    compare: 'previous_period',
    comparison: NOV,
    kpis: { occupancy: none, adr: none, revpar: none, trevpar: none, revenue: none },
    rooms: { occupied: 0, available: 0, roomRevenue: '0.00' },
    trend: { unit: 'day', points: [] },
    departments: [],
    channels: [],
    channelsNote: null,
    hotels: null,
    notes: [],
    ...overrides,
  }
}

describe('compactNaira', () => {
  it('reads millions with one decimal and a lower-case m', () => {
    expect(compactNaira('48249000.00')).toBe('₦48.2m')
    expect(compactNaira('1463400000.00')).toBe('₦1,463.4m')
    expect(compactNaira('3000000.00')).toBe('₦3m')
  })
  it('reads thousands as k and small amounts in whole naira, with a true minus', () => {
    expect(compactNaira('92400.00')).toBe('₦92k')
    expect(compactNaira('640.40')).toBe('₦640')
    expect(compactNaira('-4500.00')).toBe('−₦5k')
  })
})

describe('change', () => {
  it('says occupancy moved in points', () => {
    expect(change('78.4', '74.2', 'points', NOV)).toEqual({
      direction: 'up',
      words: '4.2 pts up on Nov',
      short: '+4.2 pts',
    })
    expect(change('70.0', '74.2', 'points', NOV).words).toBe('4.2 pts down on Nov')
  })
  it('says money moved in percent and naira', () => {
    expect(change('11200000.00', '10000000.00', 'money', NOV)).toEqual({
      direction: 'up',
      words: '12% up · ₦1.2m more on Nov',
      short: '+12%',
    })
    expect(change('97000.00', '100000.00', 'money', NOV).words).toBe('3% down · ₦3k less on Nov')
  })
  it('says the same, and under 1% for a small move', () => {
    expect(change('92400.00', '92400.00', 'money', NOV).words).toBe('Same as Nov')
    expect(change('100400.00', '100000.00', 'money', NOV).words).toBe(
      'Under 1% up · ₦400 more on Nov',
    )
  })
  it('names the dates when the comparison has no figures, and says nothing without one', () => {
    expect(change('78.4', null, 'points', NOV).words).toBe('No figures for 1–21 Nov')
    expect(change('78.4', '70.0', 'points', null).direction).toBe('none')
    expect(change('78.4', null, 'points', null).words).toBe('')
  })
  it('has no percent against zero', () => {
    expect(change('5000.00', '0.00', 'money', NOV)).toMatchObject({
      words: '₦5k more on Nov',
      short: 'New',
    })
  })
})

describe('header and notes', () => {
  it('reads where, the period and the comparison', () => {
    expect(headerLine('All hotels', overview())).toBe(
      'All hotels · December so far, to 21 Dec · vs 1–21 Nov',
    )
    expect(headerLine('Kora Victoria Island', overview({ comparison: null }))).toBe(
      'Kora Victoria Island · December so far, to 21 Dec',
    )
  })
  it('names hotels whose audit is behind before the server notes', () => {
    const data = overview({
      notes: ["Kora Lekki isn't live yet."],
      period: {
        ...overview().period,
        hotelsBehind: [{ id: '0195', name: 'Kora Abuja', to: '2026-12-19' }],
      },
    })
    expect(noteLines(data)).toEqual(['Kora Abuja to 19 Dec', "Kora Lekki isn't live yet."])
  })
})

describe('effectiveCompare', () => {
  it('reads Year to date against last year only', () => {
    expect(effectiveCompare('year_to_date', 'previous_period')).toBe('last_year')
    expect(effectiveCompare('this_month', 'previous_period')).toBe('previous_period')
    expect(effectiveCompare('last_month', 'last_year')).toBe('last_year')
  })
})

describe('keptLine', () => {
  it('says when same time last year starts showing', () => {
    expect(keptLine('2026-12-12')).toBe(
      'Kept from 12 Dec 2026. Same time last year shows from 12 Dec 2027.',
    )
    expect(keptLine('2028-02-29')).toBe(
      'Kept from 29 Feb 2028. Same time last year shows from 1 Mar 2029.',
    )
    expect(keptLine(null)).toBe('Same time last year shows a year after the first night audit.')
  })
})

describe('figures', () => {
  it('shows a dash with nothing to divide by', () => {
    expect(percent(null)).toBe('—')
    expect(percent('78.4')).toBe('78.4%')
    expect(wholePercent('61.6')).toBe('62%')
    expect(share('62.2')).toBe('62.2%')
    expect(share('-0.1')).toBe('−0.1%')
  })
  it('rounds the RevPAR axis up to a round figure', () => {
    expect(niceMax(72440)).toBe(100000)
    expect(niceMax(180000)).toBe(200000)
    expect(niceMax(0)).toBe(1)
  })
})
