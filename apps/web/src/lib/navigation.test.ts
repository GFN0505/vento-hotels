import { describe, expect, it } from 'vitest'
import { ALL_MODULES, visibleGroups } from './navigation'

const allOn = () => true
const labels = (
  role: Parameters<typeof visibleGroups>[0],
  has: Parameters<typeof visibleGroups>[1] = allOn,
  can?: (permission: string) => boolean,
) => visibleGroups(role, has, can).flatMap((group) => group.entries.map((entry) => entry.label))

describe('navigation', () => {
  it('sends a role with the power log but not the board to Assets & power', () => {
    const maintenance = (can: (permission: string) => boolean) =>
      visibleGroups('viewer', allOn, can)
        .flatMap((group) => group.entries)
        .find((entry) => entry.label === 'Maintenance')?.to
    expect(maintenance((p) => p === 'power_log.view')).toBe('/maintenance/power')
    expect(maintenance((p) => p === 'power_log.view' || p === 'work_order.manage')).toBe(
      '/maintenance',
    )
  })

  it('sends a head of department who only raises requisitions to Requisitions (brick 11)', () => {
    const stores = (can: (permission: string) => boolean) =>
      visibleGroups('housekeeping_supervisor', allOn, can)
        .flatMap((group) => group.entries)
        .find((entry) => entry.label === 'Stores')?.to
    expect(stores((p) => p === 'requisition.raise')).toBe('/stores/requisitions')
    expect(stores((p) => p === 'requisition.raise' || p === 'stock.count')).toBe('/stores')
    expect(stores(() => false)).toBeUndefined()
  })

  it('shows group admins every module, grouped as in the design', () => {
    expect(labels('group_admin')).toHaveLength(ALL_MODULES.length)
    expect(visibleGroups('group_admin', allOn).map((g) => g.label)).toEqual([
      'Front office',
      'Revenue',
      'Operations',
      'Back office',
    ])
  })

  it("leaves the staff screens out of the owner's menu, and keeps the Guest inbox", () => {
    const owner = labels('owner')
    for (const staff of ['My rooms', 'Inspections', 'Room checks', 'Lost and found']) {
      expect(owner).not.toContain(staff)
    }
    expect(owner).not.toContain('Restaurant & bar')
    expect(owner).toContain('Guest inbox')
    expect(owner).toContain('Finance')
    expect(owner).toHaveLength(ALL_MODULES.length - 5)
  })

  it('still shows the staff screens to the owner previewing a role that uses them', () => {
    expect(labels('waiter')).toEqual(['Restaurant & bar'])
    expect(labels('housekeeping_supervisor')).toContain('Inspections')
  })

  it('shows Finance to a GM who reads the P&L but not the books', () => {
    expect(labels('general_manager', allOn, (p) => p === 'pnl.view')).toContain('Finance')
    expect(labels('general_manager', allOn, () => false)).not.toContain('Finance')
  })

  it('shows each role only the modules it uses', () => {
    expect(labels('waiter')).toEqual(['Restaurant & bar'])
    expect(labels('room_attendant')).toEqual([
      'Tape chart',
      'Housekeeping',
      'My rooms',
      'Room checks',
      'Lost and found',
    ])
    expect(labels('front_desk')).toEqual([
      'Reservations',
      'Tape chart',
      'Front desk',
      'Cash',
      'Night audit',
      'Reports',
      'Corporate accounts',
      'Guests & sales',
      'Guest inbox',
      'Housekeeping',
      'Lost and found',
    ])
  })

  it('shows Reports to whoever can open at least one report', () => {
    const reports = (role: Parameters<typeof visibleGroups>[0], can: (p: string) => boolean) =>
      labels(role, allOn, can).includes('Reports')
    expect(reports('front_desk', (p) => p === 'guest_register.export')).toBe(true)
    expect(reports('finance', (p) => p === 'leakage.view')).toBe(true)
    expect(reports('housekeeping_supervisor', (p) => p === 'room.status')).toBe(false)
  })

  it('shows Cash to whoever runs a shift or reads every shift', () => {
    const cash = (role: Parameters<typeof visibleGroups>[0], can: (p: string) => boolean) =>
      labels(role, allOn, can).includes('Cash')
    expect(cash('cashier', (p) => p === 'cashier_shift.operate')).toBe(true)
    expect(cash('finance', (p) => p === 'leakage.view')).toBe(true)
    expect(cash('waiter', () => false)).toBe(false)
  })

  it('hides modules that are switched off for the group', () => {
    expect(labels('group_admin', (feature) => feature === 'restaurant_pos')).toEqual([
      'Restaurant & bar',
    ])
    expect(visibleGroups('owner', () => false)).toEqual([])
  })

  it('shows a built module to roles with any of its permissions, whatever the role', () => {
    const rates = (can: (p: string) => boolean) =>
      labels('front_desk', allOn, can).includes('Rates & channels')
    expect(rates(() => false)).toBe(false)
    expect(rates((p) => p === 'rooms.setup')).toBe(true)
    // Rate plans (brick 2): a revenue manager edits rates without setting up rooms.
    expect(rates((p) => p === 'rates.edit')).toBe(true)
    // The front desk reads rates to quote by phone.
    expect(rates((p) => p === 'reservation.manage')).toBe(true)
    // A GM whose rooms and rates permissions were taken away no longer sees it.
    expect(labels('general_manager', allOn, () => false)).not.toContain('Rates & channels')
  })

  it('gives every module a unique path', () => {
    const paths = ALL_MODULES.map((entry) => entry.to)
    expect(new Set(paths).size).toBe(paths.length)
  })
})
