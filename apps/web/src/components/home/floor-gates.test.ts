import type { Feature, Permission } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { liveOf, readsDiscrepancies, readsPowerLog } from './floor-gates'

const reader = (features: Feature[], permissions: Permission[]) => ({
  has: (feature: Feature) => features.includes(feature),
  can: (permission: Permission) => permissions.includes(permission),
})

describe('which real figures a Home shows (stage-2-housekeeping-homes.md)', () => {
  const both: Feature[] = ['front_desk', 'housekeeping']

  it('shows discrepancies only with both modules and the Leakage read', () => {
    expect(readsDiscrepancies(reader(both, ['leakage.view']))).toBe(true)
    expect(readsDiscrepancies(reader(both, ['room_discrepancy.resolve']))).toBe(true)
    // A GM with View leakage but the front desk module off.
    expect(readsDiscrepancies(reader(['housekeeping'], ['leakage.view']))).toBe(false)
    // A supervisor by default.
    expect(readsDiscrepancies(reader(both, ['room.status', 'housekeeping.assign']))).toBe(false)
  })

  it('gives each floor role its Home only when it can read the screen behind it', () => {
    expect(liveOf('housekeeping', reader(both, ['room.status']))).toBe('housekeeping')
    // A supervisor with the housekeeping module off keeps the placeholder tiles.
    expect(liveOf('housekeeping', reader(['front_desk'], ['room.status']))).toBeNull()
    expect(liveOf('attendant', reader(both, ['housekeeping.clean']))).toBe('attendant')
    expect(liveOf('attendant', reader(both, ['room.status']))).toBeNull()
    expect(liveOf('maintenance', reader(both, ['work_order.manage']))).toBe('maintenance')
    expect(liveOf('maintenance', reader(both, ['work_order.report']))).toBeNull()
    expect(liveOf('hotel', reader(['housekeeping'], ['reservation.manage']))).toBeNull()
    expect(liveOf('hotel', reader(both, ['reservation.manage']))).toBe('hotel')
    expect(liveOf(undefined, reader(both, ['reservation.manage']))).toBeNull()
  })

  it('reads the power log with view or manage', () => {
    expect(readsPowerLog(reader(both, ['power_log.view']))).toBe(true)
    expect(readsPowerLog(reader(both, ['power_log.manage']))).toBe(true)
    expect(readsPowerLog(reader(['front_desk'], ['power_log.view']))).toBe(false)
    expect(readsPowerLog(reader(both, ['work_order.manage']))).toBe(false)
  })
})
