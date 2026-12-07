// Which real figures a person's Home shows (spec: stage-2-housekeeping-homes.md): the role sets the
// Home, and the person must be able to read the screen behind it, else the role's placeholder tiles
// stay as a fallback. The server checks every read again; this only avoids a tile that leads to "no
// access".
import {
  type Feature,
  type Permission,
  RESERVATION_READERS,
  TAPE_CHART_READERS,
} from '@vento/shared'
import type { RoleFocus } from './role-focus'

export type Reader = {
  has: (feature: Feature) => boolean
  can: (permission: Permission) => boolean
}

// Front desk's day and the hotel today need the front desk module and a reservation read.
export const readsDay = (me: Reader) =>
  me.has('front_desk') && RESERVATION_READERS.some((permission) => me.can(permission))

// Open discrepancies are read on Leakage: both modules and View leakage or Resolve.
export const readsDiscrepancies = (me: Reader) =>
  me.has('housekeeping') &&
  me.has('front_desk') &&
  (me.can('leakage.view') || me.can('room_discrepancy.resolve'))

export const readsPowerLog = (me: Reader) =>
  me.has('housekeeping') && (me.can('power_log.view') || me.can('power_log.manage'))

export function liveOf(live: RoleFocus['live'], me: Reader): RoleFocus['live'] | null {
  if (live === 'desk' || live === 'hotel') return readsDay(me) ? live : null
  if (!me.has('housekeeping')) return null
  if (live === 'housekeeping') {
    return TAPE_CHART_READERS.some((permission) => me.can(permission)) ? live : null
  }
  if (live === 'attendant') return me.can('housekeeping.clean') ? live : null
  if (live === 'maintenance') return me.can('work_order.manage') ? live : null
  return null
}
