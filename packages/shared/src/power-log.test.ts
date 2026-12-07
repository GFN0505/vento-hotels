import { describe, expect, it } from 'vitest'
import {
  averageHours,
  dayCost,
  formatQuantity,
  inPowerLogWindow,
  perOccupiedRoom,
  powerLogWindow,
  priceOn,
  savePowerLogInputSchema,
  tankLevel,
} from './power-log.ts'

const base = {
  idempotencyKey: '019a0000-0000-7000-8000-000000000001',
  propertyId: '019a0000-0000-7000-8000-000000000002',
  businessDate: '2026-11-25',
  gridHours: '9.5',
  generatorHours: '14.5',
  solarKwh: '182',
  dieselUsed: '840',
  dieselAdded: '0',
  occurredAt: '2026-11-25T17:00:00.000Z',
}

describe('power log maths (spec: stage-2-power-log.md)', () => {
  it("costs a day at the latest delivery's price, rounded once", () => {
    expect(dayCost('840.0', '1150.00')).toBe('966000.00')
    expect(dayCost('0.3', '0.05')).toBe('0.02')
    expect(dayCost('840', null)).toBeNull()
  })

  it('divides by occupied rooms only after the day close', () => {
    expect(perOccupiedRoom('966000.00', 92)).toBe('10500.00')
    expect(perOccupiedRoom('1161500.00', 97)).toBe('11974.23')
    expect(perOccupiedRoom('100.00', 3)).toBe('33.33')
    expect(perOccupiedRoom('966000.00', null)).toBeNull()
    expect(perOccupiedRoom('966000.00', 0)).toBeNull()
    expect(perOccupiedRoom(null, 92)).toBeNull()
  })

  it('finds the price in force on a date', () => {
    const deliveries = [
      { businessDate: '2026-11-12', pricePerLitre: '1100.00' },
      { businessDate: '2026-11-22', pricePerLitre: '1150.00' },
    ]
    expect(priceOn(deliveries, '2026-11-11')).toBeNull()
    expect(priceOn(deliveries, '2026-11-21')).toBe('1100.00')
    expect(priceOn(deliveries, '2026-11-22')).toBe('1150.00')
    expect(priceOn(deliveries, '2026-11-25')).toBe('1150.00')
  })

  it('averages hours and reads the tank', () => {
    expect(averageHours(['9.5', '11.0', '6.5'])).toBe('9.0')
    expect(averageHours([])).toBeNull()
    expect(tankLevel('18600', 30000, '800')).toEqual({ percent: 62, daysLeft: 23 })
    expect(tankLevel(null, 30000, '800')).toEqual({ percent: null, daysLeft: null })
    expect(tankLevel('18600', 0, '800')).toEqual({ percent: null, daysLeft: null })
    expect(tankLevel('18600', 30000, null)).toEqual({ percent: 62, daysLeft: null })
    // A dip logged before a generator was archived never reads over 100%.
    expect(tankLevel('18600', 15000, '800')).toEqual({ percent: 100, daysLeft: 23 })
  })

  it('takes the business date and 6 days back, never a future date', () => {
    expect(powerLogWindow('2026-11-25')).toEqual({ from: '2026-11-19', to: '2026-11-25' })
    expect(inPowerLogWindow('2026-11-19', '2026-11-25')).toBe(true)
    expect(inPowerLogWindow('2026-11-18', '2026-11-25')).toBe(false)
    expect(inPowerLogWindow('2026-11-26', '2026-11-25')).toBe(false)
  })

  it('formats quantities without a trailing .0', () => {
    expect(formatQuantity('4000.0')).toBe('4,000')
    expect(formatQuantity('9.5')).toBe('9.5')
  })
})

describe('savePowerLogInputSchema', () => {
  it('normalises quantities and asks for the price with a delivery', () => {
    const parsed = savePowerLogInputSchema.parse(base)
    expect(parsed).toMatchObject({ gridHours: '9.5', solarKwh: '182.0', dieselUsed: '840.0' })
    const delivery = savePowerLogInputSchema.safeParse({ ...base, dieselAdded: '4000' })
    expect(delivery.success).toBe(false)
    expect(delivery.error?.issues[0]?.path).toEqual(['pricePerLitre'])
    expect(
      savePowerLogInputSchema.safeParse({ ...base, dieselAdded: '4000', pricePerLitre: '1150' })
        .success,
    ).toBe(true)
  })

  it('takes the device time only when sent, and a reason of 3 characters or more', () => {
    const { occurredAt: _, ...online } = base
    expect(savePowerLogInputSchema.parse(online).occurredAt).toBeUndefined()
    expect(savePowerLogInputSchema.safeParse({ ...base, reason: 'ok' }).success).toBe(false)
    expect(savePowerLogInputSchema.safeParse({ ...base, reason: 'Meter misread' }).success).toBe(
      true,
    )
  })

  it('refuses negative numbers, more than 24 grid hours and two decimals', () => {
    expect(savePowerLogInputSchema.safeParse({ ...base, gridHours: '24.5' }).success).toBe(false)
    expect(savePowerLogInputSchema.safeParse({ ...base, dieselUsed: '-1' }).success).toBe(false)
    expect(savePowerLogInputSchema.safeParse({ ...base, solarKwh: '1.25' }).success).toBe(false)
    // An empty field is a message, never a crash (the sheet checks as people type).
    const empty = savePowerLogInputSchema.safeParse({ ...base, gridHours: '', dieselAdded: 'x' })
    expect(empty.error?.issues.map((i) => i.message)).toEqual([
      'Enter hours from 0 to 24.',
      'Enter litres, 0 or more.',
    ])
  })
})
