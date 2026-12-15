import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MATRIX,
  defaultRule,
  limitKindOf,
  PERMISSION_GROUPS,
  PERMISSION_KEYS,
  POS_MENU_READERS,
} from './permissions.ts'
import { MEMBER_ROLES } from './roles.ts'

describe('default permissions matrix (docs/DOMAIN.md)', () => {
  it('covers every role', () => {
    expect(Object.keys(DEFAULT_MATRIX).sort()).toEqual([...MEMBER_ROLES].sort())
  })

  it('gives the owner everything, and only the owner changes permissions', () => {
    for (const key of PERMISSION_KEYS) expect(defaultRule('owner', key).allowed).toBe(true)
    expect(defaultRule('group_admin', 'permissions.manage').allowed).toBe(false)
    expect(defaultRule('general_manager', 'permissions.manage').allowed).toBe(false)
  })

  it('matches the seed limits in the DOMAIN table', () => {
    expect(defaultRule('front_desk', 'stay.rate_override')).toEqual({ allowed: true, limit: '10' })
    expect(defaultRule('revenue_manager', 'stay.rate_override').limit).toBe('25')
    expect(defaultRule('general_manager', 'stay.rate_override').limit).toBe('50')
    expect(defaultRule('general_manager', 'refund').limit).toBe('100000')
    expect(defaultRule('finance', 'refund')).toEqual({ allowed: true, limit: null })
    expect(defaultRule('cashier', 'pos.discount').limit).toBe('5')
    expect(defaultRule('fnb_manager', 'pos.discount').limit).toBe('20')
    // Brick 10, owner's answer to question 3.
    expect(defaultRule('front_desk', 'refund')).toEqual({ allowed: true, limit: '20000' })
    expect(defaultRule('cashier', 'refund')).toEqual({ allowed: true, limit: '20000' })
  })

  it('gives brick 10 its rows: posting, payments, confirmations, check-out and forfeits', () => {
    const who = (permission: Parameters<typeof defaultRule>[1]) =>
      MEMBER_ROLES.filter((role) => defaultRule(role, permission).allowed).sort()
    expect(who('folio.post')).toEqual([
      'cashier',
      'finance',
      'front_desk',
      'general_manager',
      'group_admin',
      'owner',
    ])
    expect(who('payment.take')).toEqual(who('cashier_shift.operate'))
    expect(who('payment.confirm_transfer')).toEqual([
      'finance',
      'general_manager',
      'group_admin',
      'owner',
    ])
    // Brick 11: the same people as confirming a transfer, so nobody loses anything.
    expect(who('payment.match')).toEqual(who('payment.confirm_transfer'))
    expect(who('stay.check_out')).toEqual(['front_desk', 'general_manager', 'group_admin', 'owner'])
    expect(who('stay.check_out_reverse')).toEqual(['general_manager', 'group_admin', 'owner'])
    expect(who('deposit.forfeit')).toEqual(['finance', 'general_manager', 'group_admin', 'owner'])
  })

  it('lets owners, group admins and GMs set up rooms, and nobody else by default', () => {
    const allowed = MEMBER_ROLES.filter((role) => defaultRule(role, 'rooms.setup').allowed)
    expect(allowed.sort()).toEqual(['general_manager', 'group_admin', 'owner'])
  })

  it("lets owners, group admins and GMs change a hotel's times, and nobody else by default", () => {
    const allowed = MEMBER_ROLES.filter(
      (role) => defaultRule(role, 'property.operating_times').allowed,
    )
    expect(allowed.sort()).toEqual(['general_manager', 'group_admin', 'owner'])
    expect(defaultRule('general_manager', 'setup.manage').allowed).toBe(false)
  })

  it('lets finance, owners and group admins set up taxes and payments, and nobody else', () => {
    const allowed = MEMBER_ROLES.filter((role) => defaultRule(role, 'finance.setup').allowed)
    expect(allowed.sort()).toEqual(['finance', 'group_admin', 'owner'])
  })

  it('lets GMs, finance, owners and group admins enter FX rates, and nobody else', () => {
    const allowed = MEMBER_ROLES.filter((role) => defaultRule(role, 'fx.enter').allowed)
    expect(allowed.sort()).toEqual(['finance', 'general_manager', 'group_admin', 'owner'])
  })

  it('denies what the table leaves blank', () => {
    expect(defaultRule('waiter', 'pos.void_after_send').allowed).toBe(false)
    expect(defaultRule('front_desk', 'deposit.forfeit').allowed).toBe(false)
    expect(defaultRule('viewer', 'reservation.manage').allowed).toBe(false)
  })

  it('only sets limits on permissions that have a limit kind', () => {
    for (const role of MEMBER_ROLES) {
      for (const key of PERMISSION_KEYS) {
        const rule = defaultRule(role, key)
        if (rule.limit !== null) expect(limitKindOf(key)).toBeDefined()
      }
    }
  })
})

describe('front desk check-in rows (spec: stage-1-front-desk-check-in.md)', () => {
  it('lets the front desk, GMs and owners check in; only GMs and owners reverse, see IDs or skip the photo', () => {
    const roles = (permission: Parameters<typeof defaultRule>[1]) =>
      MEMBER_ROLES.filter((role) => defaultRule(role, permission).allowed).sort()
    expect(roles('stay.check_in')).toEqual([
      'front_desk',
      'general_manager',
      'group_admin',
      'owner',
    ])
    for (const permission of ['stay.check_in_reverse', 'guest.id_view', 'guest.id_skip'] as const) {
      expect(roles(permission)).toEqual(['general_manager', 'group_admin', 'owner'])
    }
  })
})

describe('PERMISSION_GROUPS', () => {
  it('lists every permission exactly once', () => {
    const grouped = PERMISSION_GROUPS.flatMap((group) => group.permissions)
    expect([...grouped].sort()).toEqual([...PERMISSION_KEYS].sort())
  })

  it('lets housekeeping supervisors and GMs assign rooms (Stage 2 plan ⚑ 10)', () => {
    const allowed = MEMBER_ROLES.filter((role) => defaultRule(role, 'housekeeping.assign').allowed)
    expect(allowed.sort()).toEqual([
      'general_manager',
      'group_admin',
      'housekeeping_supervisor',
      'owner',
    ])
  })

  it('lets room attendants and supervisors work their rooms (Stage 2 plan ⚑ 10)', () => {
    const allowed = MEMBER_ROLES.filter((role) => defaultRule(role, 'housekeeping.clean').allowed)
    expect(allowed.sort()).toEqual([
      'group_admin',
      'housekeeping_supervisor',
      'owner',
      'room_attendant',
    ])
  })

  it('lets housekeeping supervisors and GMs inspect rooms (Stage 2 plan ⚑ 10)', () => {
    const allowed = MEMBER_ROLES.filter((role) => defaultRule(role, 'housekeeping.inspect').allowed)
    expect(allowed.sort()).toEqual([
      'general_manager',
      'group_admin',
      'housekeeping_supervisor',
      'owner',
    ])
  })

  it('lets every operational role report a fault, and maintenance and GMs manage them (⚑ 10)', () => {
    const report = MEMBER_ROLES.filter((role) => defaultRule(role, 'work_order.report').allowed)
    expect(report.sort()).toEqual([
      'cashier',
      'fnb_manager',
      'front_desk',
      'general_manager',
      'group_admin',
      'housekeeping_supervisor',
      'maintenance',
      'owner',
      'room_attendant',
      'storekeeper',
      'waiter',
    ])
    const manage = MEMBER_ROLES.filter((role) => defaultRule(role, 'work_order.manage').allowed)
    expect(manage.sort()).toEqual(['general_manager', 'group_admin', 'maintenance', 'owner'])
  })
  it('gives room checks to attendants and supervisors, and resolving to GMs and owners (⚑ 10)', () => {
    const checks = MEMBER_ROLES.filter((role) => defaultRule(role, 'room_check.do').allowed)
    expect(checks.sort()).toEqual([
      'group_admin',
      'housekeeping_supervisor',
      'owner',
      'room_attendant',
    ])
    const resolve = MEMBER_ROLES.filter(
      (role) => defaultRule(role, 'room_discrepancy.resolve').allowed,
    )
    expect(resolve.sort()).toEqual(['general_manager', 'group_admin', 'owner'])
  })

  it('lets attendants, supervisors and GMs post minibar items, with no limit (⚑ 10, ⚑ 14)', () => {
    const allowed = MEMBER_ROLES.filter((role) => defaultRule(role, 'minibar.post').allowed)
    expect(allowed.sort()).toEqual([
      'general_manager',
      'group_admin',
      'housekeeping_supervisor',
      'owner',
      'room_attendant',
    ])
    expect(defaultRule('room_attendant', 'minibar.post').limit).toBeNull()
    expect(defaultRule('front_desk', 'minibar.post').allowed).toBe(false)
  })
  it('lets everyone who reports faults log found items, and supervisors, the desk and GMs manage them', () => {
    const log = MEMBER_ROLES.filter((role) => defaultRule(role, 'lost_found.log').allowed)
    const report = MEMBER_ROLES.filter((role) => defaultRule(role, 'work_order.report').allowed)
    expect(log.sort()).toEqual(report.sort())
    const manage = MEMBER_ROLES.filter((role) => defaultRule(role, 'lost_found.manage').allowed)
    expect(manage.sort()).toEqual([
      'front_desk',
      'general_manager',
      'group_admin',
      'housekeeping_supervisor',
      'owner',
    ])
    expect(defaultRule('room_attendant', 'lost_found.manage').allowed).toBe(false)
  })
  it('lets maintenance and GMs log power and diesel, and only GMs and the owner set its target', () => {
    const who = (permission: Parameters<typeof defaultRule>[1]) =>
      MEMBER_ROLES.filter((role) => defaultRule(role, permission).allowed).sort()
    const team = ['general_manager', 'group_admin', 'maintenance', 'owner']
    expect(who('power_log.manage')).toEqual(team)
    expect(who('power_log.view')).toEqual(team)
    expect(who('power_log.target')).toEqual(['general_manager', 'group_admin', 'owner'])
  })
  it('lets the F&B manager, GMs and the owner set up outlets and menus, not waiters or cashiers', () => {
    const who = MEMBER_ROLES.filter((role) => defaultRule(role, 'pos.setup').allowed).sort()
    expect(who).toEqual(['fnb_manager', 'general_manager', 'group_admin', 'owner'])
  })
  it('lets waiters, cashiers, the F&B manager, GMs and the owner take orders (brick 2)', () => {
    const who = MEMBER_ROLES.filter((role) => defaultRule(role, 'pos.order').allowed).sort()
    expect(who).toEqual([
      'cashier',
      'fnb_manager',
      'general_manager',
      'group_admin',
      'owner',
      'waiter',
    ])
    expect(POS_MENU_READERS).toContain('pos.order')
  })
  it('lets HR keep employees, HR and finance see pay, and finance set up payroll (brick 12)', () => {
    const who = (permission: Parameters<typeof defaultRule>[1]) =>
      MEMBER_ROLES.filter((role) => defaultRule(role, permission).allowed).sort()
    expect(who('employee.manage')).toEqual(['group_admin', 'hr', 'owner'])
    expect(who('employee.pay_view')).toEqual(['finance', 'group_admin', 'hr', 'owner'])
    expect(who('payroll.setup')).toEqual(['finance', 'group_admin', 'owner'])
    expect(defaultRule('hr', 'data.import').allowed).toBe(true)
    expect(defaultRule('general_manager', 'employee.pay_view').allowed).toBe(false)
  })
  it('lets HR and finance prepare runs, finance and the owner approve, finance pay (brick 13)', () => {
    const who = (permission: Parameters<typeof defaultRule>[1]) =>
      MEMBER_ROLES.filter((role) => defaultRule(role, permission).allowed).sort()
    expect(who('payroll.prepare')).toEqual(['finance', 'group_admin', 'hr', 'owner'])
    expect(who('payroll.approve')).toEqual(['finance', 'group_admin', 'owner'])
    expect(who('payroll.pay')).toEqual(['finance', 'group_admin', 'owner'])
  })
})
