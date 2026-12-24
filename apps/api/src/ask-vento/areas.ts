// The parts of Vento a person can open, for Ask Vento's "what's switched on / can I…?" line and
// for which help articles they may read. The menu entries mirror the web app's menu
// (apps/web/src/lib/navigation.ts: each entry's feature and `needs`), so Ask Vento says what the
// menu shows; keep the two together. The rest are pages inside a module or under Settings, used to
// gate help articles (apps/web/src/routes/_app/settings.tsx for the Settings sections).
import {
  type AskVentoPage,
  CITY_LEDGER_READERS,
  CORPORATE_READERS,
  FEATURE_KEYS,
  FEATURES,
  type Feature,
  isGroupAdmin,
  type Permission,
  POS_MENU_READERS,
  RESERVATION_READERS,
  STORE_READERS,
  TAPE_CHART_READERS,
} from '@vento/shared'
import { type Access, can } from '../tenancy/access.ts'

export type Area = {
  label: string
  // Where its help articles link; null for help with no page of its own.
  page: AskVentoPage | null
  // The module switches it sits behind, any of them on (Data import: front desk or HR & payroll,
  // as the web's Settings); [] for the platform (Settings, signing in).
  features: readonly Feature[]
  // Anyone with any of these opens it; [] for everyone in the group.
  needs: readonly Permission[]
  // On the menu, so listed in the "can open" line; the rest only gate help articles.
  menu: boolean
  // A page for the whole group (Settings, guests), so its link keeps the hotel switch as it is.
  group?: true
}

const menu = (
  label: string,
  page: AskVentoPage,
  feature: Feature,
  needs: readonly Permission[],
): Area => ({ label, page, features: [feature], needs, menu: true })
const inside = (
  label: string,
  page: AskVentoPage | null,
  feature: Feature | readonly Feature[] | null,
  needs: readonly Permission[],
): Area => ({
  label,
  page,
  features: feature === null ? [] : typeof feature === 'string' ? [feature] : feature,
  needs,
  menu: false,
})
const forGroup = (area: Area): Area => ({ ...area, group: true })

const REPORT_READERS: readonly Permission[] = [
  ...RESERVATION_READERS,
  'guest_register.export',
  'payment.take',
  'rates.edit',
  'cashier_shift.operate',
  'corporate.manage',
  'corporate.credit',
  'city_ledger.receive',
  'ledger.view',
]

export const AREAS = {
  reservations: menu('Reservations', '/reservations', 'front_desk', RESERVATION_READERS),
  tape_chart: menu('Tape chart', '/tape-chart', 'front_desk', TAPE_CHART_READERS),
  front_desk: menu('Front desk', '/front-desk', 'front_desk', RESERVATION_READERS),
  cash: menu('Cash', '/cash', 'front_desk', ['cashier_shift.operate', 'leakage.view']),
  night_audit: menu('Night audit', '/night-audit', 'front_desk', [
    'night_audit.run',
    'leakage.view',
  ]),
  reports: menu('Reports', '/reports', 'front_desk', REPORT_READERS),
  corporate: menu('Corporate accounts', '/corporate', 'front_desk', [
    ...RESERVATION_READERS,
    'corporate.manage',
    'city_ledger.settle',
  ]),
  guests: forGroup(
    menu('Guests & sales', '/guests', 'guests_sales', [
      ...RESERVATION_READERS,
      'guest_messages.setup',
      'corporate.manage',
      'city_ledger.settle',
    ]),
  ),
  inbox: menu('Guest inbox', '/inbox', 'booking_engine', ['inbox.answer']),
  rates: menu('Rates & channels', '/rates', 'front_desk', [
    'rooms.setup',
    'rates.edit',
    'reservation.manage',
  ]),
  housekeeping: menu('Housekeeping', '/housekeeping', 'housekeeping', TAPE_CHART_READERS),
  my_rooms: menu('My rooms', '/my-rooms', 'housekeeping', ['housekeeping.clean']),
  inspections: menu('Inspections', '/inspections', 'housekeeping', ['housekeeping.inspect']),
  room_checks: menu('Room checks', '/room-checks', 'housekeeping', ['room_check.do']),
  lost_found: menu('Lost and found', '/lost-and-found', 'housekeeping', [
    'lost_found.log',
    'lost_found.manage',
  ]),
  maintenance: menu('Maintenance', '/maintenance', 'housekeeping', [
    'work_order.manage',
    'power_log.manage',
    'power_log.view',
  ]),
  restaurant: menu('Restaurant & bar', '/restaurant', 'restaurant_pos', POS_MENU_READERS),
  stores: menu('Stores', '/stores', 'inventory', [
    ...STORE_READERS,
    'requisition.raise',
    'requisition.approve',
    'stock.issue',
    'stock.transfer',
  ]),
  finance: menu('Finance', '/finance', 'finance', [
    'ledger.view',
    'pnl.view',
    'supplier.manage',
    'bill.enter',
    'bill.approve',
    'bill.pay',
    'petty_cash.spend',
  ]),
  employees: menu('Employees', '/employees', 'hr_payroll', [
    'employee.manage',
    'employee.pay_view',
  ]),
  roster: menu('Roster', '/roster', 'rosters_attendance', ['roster.manage', 'attendance.correct']),
  attendance: menu('Attendance', '/attendance', 'rosters_attendance', [
    'roster.manage',
    'attendance.correct',
  ]),
  leave: menu('Leave', '/leave', 'rosters_attendance', ['leave.enter', 'leave.approve']),
  analytics: menu('Analytics', '/analytics', 'analytics', ['analytics.view']),
  ask_vento: menu('Ask Vento', '/ask', 'ask_vento', ['analytics.view']),
  leakage: menu('Leakage', '/leakage', 'front_desk', ['leakage.view']),
  // Inside a module.
  deposits: inside('Cash › Deposits held', '/cash/deposits', 'front_desk', [
    'cashier_shift.operate',
    'leakage.view',
  ]),
  close_other_shift: inside(
    'Cash › Close a shift for someone else',
    '/cash/close-other',
    'front_desk',
    ['cashier_shift.close_other'],
  ),
  matching: inside('Cash › Matching', '/cash/matching', 'front_desk', ['payment.match']),
  city_ledger: inside('Corporate accounts', '/corporate', 'front_desk', CITY_LEDGER_READERS),
  guest_register: inside('Reports', '/reports', 'front_desk', ['guest_register.export']),
  rooms_setup: inside('Rates & channels › Rooms', '/rates/rooms', 'front_desk', ['rooms.setup']),
  travel_agents: forGroup(
    inside('Guests & sales › Travel agents', '/guests/agents', 'guests_sales', CORPORATE_READERS),
  ),
  booking_assistant: inside(
    'Rates & channels › Booking assistant',
    '/rates/assistant',
    'booking_assistant',
    ['assistant.setup', 'inbox.answer'],
  ),
  guest_menu: inside(
    'Restaurant & bar › Outlets and tables',
    '/restaurant/outlets',
    'restaurant_pos',
    ['pos.setup'],
  ),
  orders: inside('Stores › Purchase orders', '/stores/orders', 'inventory', [
    'purchase_order.raise',
    'purchase_order.approve',
    'stock.receive',
    'ledger.view',
  ]),
  requisitions: inside('Stores › Requisitions', '/stores/requisitions', 'inventory', [
    'requisition.raise',
    'requisition.approve',
    'stock.issue',
    'stock.transfer',
  ]),
  ledger: inside('Finance › Accounting', '/finance/accounting', 'finance', ['ledger.view']),
  bills: inside('Finance › Bills', '/finance/bills', 'finance', [
    'supplier.manage',
    'bill.enter',
    'bill.approve',
    'bill.pay',
    'petty_cash.spend',
  ]),
  bank: inside('Finance › Bank', '/finance/bank', 'finance', ['bank.reconcile']),
  tax: inside('Finance › Tax', '/finance/tax', 'finance', ['tax.remit', 'ledger.view']),
  payroll: inside('Employees › Payroll', '/employees/payroll', 'hr_payroll', [
    'payroll.prepare',
    'payroll.approve',
    'payroll.pay',
  ]),
  // Clocking in is everyone's, once rosters are on.
  clock_in: inside('Roster', '/roster', 'rosters_attendance', []),
  // Settings.
  settings_hotels: forGroup(
    inside('Settings › Hotels', '/settings/hotels', null, [
      'setup.manage',
      'property.operating_times',
    ]),
  ),
  settings_companies: forGroup(
    inside('Settings › Companies', '/settings/companies', null, [
      'setup.manage',
      'city_ledger.remind',
    ]),
  ),
  settings_members: forGroup(
    inside('Settings › Members and roles', '/settings/members', null, ['setup.manage']),
  ),
  settings_devices: forGroup(
    inside('Settings › Devices', '/settings/devices', null, ['setup.manage']),
  ),
  settings_taxes: forGroup(
    inside('Settings › Taxes and charges', '/settings/taxes', 'front_desk', [
      'finance.setup',
      'rates.edit',
      'rooms.setup',
    ]),
  ),
  settings_payments: forGroup(
    inside('Settings › Payments', '/settings/payments', 'front_desk', [
      'finance.setup',
      'rooms.setup',
      'fx.enter',
    ]),
  ),
  settings_import: forGroup(
    inside(
      'Settings › Data import',
      '/settings/import',
      ['front_desk', 'hr_payroll'],
      ['data.import'],
    ),
  ),
  settings_permissions: forGroup(
    inside('Settings › Permissions and limits', '/settings/permissions', null, [
      'setup.manage',
      'permissions.manage',
    ]),
  ),
  // Signing in, switching hotels, working offline.
  everyone: inside('Vento', null, null, []),
} as const satisfies Record<string, Area>

export type AreaKey = keyof typeof AREAS

// The group's switch first, then the role, as the menu does: owners and group admins open every
// module that's on.
export function opens(access: Access, area: Area): boolean {
  if (area.features.length > 0 && !area.features.some((f) => access.features.includes(f))) {
    return false
  }
  if (isGroupAdmin(access.role) || area.needs.length === 0) return true
  return area.needs.some((key) => can(access, key))
}

export function switchedOn(access: Access): { on: string[]; off: string[] } {
  const on = new Set(access.features)
  const labels = (keep: boolean) =>
    FEATURE_KEYS.filter((key) => on.has(key) === keep).map((key) => FEATURES[key].label)
  return { on: labels(true), off: labels(false) }
}

const ALL: readonly Area[] = Object.values(AREAS)

export function menuAreasOpen(access: Access): string[] {
  return ALL.filter((area) => area.menu && opens(access, area)).map((area) => area.label)
}

// The Settings sections this person opens, by their own names ("Members and roles").
export function settingsOpen(access: Access): string[] {
  return ALL.filter((area) => area.label.startsWith('Settings › ') && opens(access, area)).map(
    (area) => area.label.replace('Settings › ', ''),
  )
}
