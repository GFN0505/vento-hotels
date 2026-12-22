import { describe, expect, it } from 'vitest'
import {
  comparesFor,
  comparisonRange,
  datesLabel,
  lastYearOf,
  lastYearRange,
  periodRange,
} from './analytics.ts'

describe('analytics periods', () => {
  it('runs this month from the 1st to the last close, against the same days last month', () => {
    const range = periodRange('this_month', '2026-12-22', '2026-12-21')
    expect(range).toMatchObject({ from: '2026-12-01', to: '2026-12-21', startsAfterTonight: false })
    expect(range.label).toBe('December so far, to 21 Dec')
    expect(comparisonRange('this_month', range, 'previous_period')).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-21',
      label: '1–21 Nov',
      short: 'Nov',
    })
  })

  it('clamps the same days to a shorter month', () => {
    const range = periodRange('this_month', '2027-03-31', '2027-03-30')
    expect(comparisonRange('this_month', range, 'previous_period')).toMatchObject({
      from: '2027-02-01',
      to: '2027-02-28',
    })
  })

  it("shows last month in full before the month's first close", () => {
    const range = periodRange('this_month', '2026-12-01', '2026-11-30')
    expect(range).toMatchObject({ from: '2026-11-01', to: '2026-11-30', startsAfterTonight: true })
    expect(range.label).toBe("November (this month starts after tonight's audit)")
    // A whole month against the whole month before.
    expect(comparisonRange('this_month', range, 'previous_period')).toMatchObject({
      from: '2026-10-01',
      to: '2026-10-31',
    })
  })

  it('reads last month, the last 30 days and the year to date', () => {
    expect(periodRange('last_month', '2026-12-22', '2026-12-21')).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-30',
    })
    const days = periodRange('last_30_days', '2026-12-22', '2026-12-21')
    expect(days).toMatchObject({ from: '2026-11-22', to: '2026-12-21' })
    expect(comparisonRange('last_30_days', days, 'previous_period')).toMatchObject({
      from: '2026-10-23',
      to: '2026-11-21',
    })
    const ytd = periodRange('year_to_date', '2026-12-22', '2026-12-21')
    expect(ytd).toMatchObject({ from: '2026-01-01', to: '2026-12-21' })
    expect(comparisonRange('year_to_date', ytd, 'previous_period')).toBeNull()
    expect(comparisonRange('year_to_date', ytd, 'last_year')).toMatchObject({
      from: '2025-01-01',
      to: '2025-12-21',
      short: '2025',
    })
    expect(comparesFor('year_to_date')).toEqual(['last_year'])
  })

  it('drops 29 Feb from last year', () => {
    expect(lastYearOf('2028-02-29')).toBeNull()
    expect(lastYearOf('2026-12-21')).toBe('2025-12-21')
    expect(lastYearRange({ from: '2028-02-01', to: '2028-02-29' })).toEqual({
      from: '2027-02-01',
      to: '2027-02-28',
    })
    expect(lastYearRange({ from: '2028-02-29', to: '2028-03-10' })).toEqual({
      from: '2027-03-01',
      to: '2027-03-10',
    })
  })

  it('labels ranges', () => {
    expect(datesLabel({ from: '2026-11-01', to: '2026-11-21' })).toBe('1–21 Nov')
    expect(datesLabel({ from: '2026-11-28', to: '2026-12-21' })).toBe('28 Nov–21 Dec')
    expect(datesLabel({ from: '2025-12-21', to: '2026-01-19' })).toBe('21 Dec 2025–19 Jan 2026')
    expect(datesLabel({ from: '2025-12-01', to: '2025-12-21' }, true)).toBe('1–21 Dec 2025')
  })
})
