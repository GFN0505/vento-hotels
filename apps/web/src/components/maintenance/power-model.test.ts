import { describe, expect, it } from 'vitest'
import {
  dayLabel,
  deliveryWords,
  gridChangeWords,
  headerLine,
  overTarget,
  rangeWords,
  tankWords,
  todayWords,
} from './power-model'

describe('Assets & power words (stage-2-power-log.md)', () => {
  it('names the days and the week as the design does', () => {
    expect(dayLabel('2026-11-19')).toBe('Thu 19 Nov')
    expect(rangeWords('2026-11-19', '2026-11-25')).toBe('19–25 Nov 2026')
    expect(rangeWords('2026-11-28', '2026-12-04')).toBe('28 Nov – 4 Dec 2026')
    expect(rangeWords('2026-12-29', '2027-01-04')).toBe('29 Dec 2026 – 4 Jan 2027')
    expect(headerLine({ window: { from: '2026-11-19', to: '2026-11-25' }, price: '1150.00' })).toBe(
      '19–25 Nov 2026 · diesel at ₦1,150.00 per litre (last delivery)',
    )
    expect(headerLine({ window: { from: '2026-11-19', to: '2026-11-25' }, price: null })).toBe(
      '19–25 Nov 2026 · no diesel delivery logged yet',
    )
  })

  it('compares grid hours with the week before', () => {
    expect(gridChangeWords('9.6', '11.7')).toBe('−2.1 h vs the 7 days before')
    expect(gridChangeWords('9.6', '9.0')).toBe('+0.6 h vs the 7 days before')
    expect(gridChangeWords('9.6', null)).toBe('No readings the 7 days before')
    expect(gridChangeWords(null, null)).toBe('No readings yet')
  })

  it('says what the tank tile is missing', () => {
    const tank = {
      dip: '18600.0',
      dipDate: '2026-11-25',
      capacity: 30000,
      percent: 62,
      daysLeft: 23,
    }
    expect(tankWords(tank)).toBe('18,600 of 30,000 L · about 23 days')
    expect(tankWords({ ...tank, dip: null })).toBe('No dip logged yet')
    expect(tankWords({ ...tank, capacity: 0 })).toBe('Add a generator to see the tank')
  })

  it('flags a cost above the target, and writes the delivery line', () => {
    expect(overTarget('11974.23', '11000.00')).toBe(true)
    expect(overTarget('10500.00', '11000.00')).toBe(false)
    expect(overTarget(null, '11000.00')).toBe(false)
    expect(
      deliveryWords({
        businessDate: '2026-11-22',
        litres: '4000.0',
        pricePerLitre: '1150.00',
        total: '4600000.00',
        supplier: 'Total Energies depot, Apapa',
        byName: 'Sani Bello',
      }),
    ).toBe(
      'Delivery 22 Nov: 4,000 L from Total Energies depot, Apapa · ₦4,600,000.00 · logged by Sani B.',
    )
  })

  it("says how far today's row goes", () => {
    expect(todayWords(null, 'Africa/Lagos')).toBe('To now')
    expect(todayWords('2026-11-25T17:00:00.000Z', 'Africa/Lagos')).toBe('To 18:00')
  })
})
