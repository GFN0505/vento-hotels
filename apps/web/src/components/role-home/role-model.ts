// Every role's Home from `home.work` (spec: docs/specs/stage-5-role-homes-polish.md), kept pure so
// the words are unit-tested. Each Home answers one question: a hero figure top left with its
// progress or comparison, a few supporting tiles, what needs the person now, and one list. Counts
// and today's work only (money totals stay in Finance, room performance in Analytics). A part the
// server left out (switched off, or a list the person can't open) leaves its tiles out too.
import type { HomePart, HomeWork, MemberRole } from '@vento/shared'
import { formatRateDate } from '@vento/shared'
import { clock, plural } from '../home/figures-model'
import { financeView, storesView } from './back-views'
import { deskView, hotelLeadView } from './desk-views'
import { type RoleView, view } from './model-kit'
import { bookingsView, peopleView, setupView } from './people-views'
import { cashierView, fnbView, waiterView } from './pos-views'

export type { Hero, Need, RoleIcon, RoleTile, RoleView, Row, Tone } from './model-kit'

// What each role's Home asks for. Front desk and those who run a hotel keep their day figures
// (home.desk, home.hotel) and add these; floor roles with their own screens (housekeeping, the
// attendant, maintenance) aren't here.
const PARTS: Partial<Record<MemberRole, HomePart[]>> = {
  owner: ['desk', 'pos', 'people', 'stores'],
  viewer: ['desk', 'pos', 'people', 'stores'],
  group_admin: ['desk', 'pos', 'people', 'stores'],
  general_manager: ['desk', 'pos', 'people', 'stores'],
  front_desk: ['desk'],
  revenue_manager: ['bookings'],
  sales: ['bookings'],
  fnb_manager: ['pos', 'stores'],
  waiter: ['myTables'],
  cashier: ['cashier'],
  storekeeper: ['stores'],
  finance: ['finance'],
  hr: ['people'],
}

// All hotels: finance and HR add their hotels up; the group admin sees setup health beside the
// owner's group view.
const GROUP_PARTS: Partial<Record<MemberRole, HomePart[]>> = {
  group_admin: ['setup'],
  finance: ['finance'],
  hr: ['people'],
  revenue_manager: ['bookings'],
  sales: ['bookings'],
  storekeeper: ['stores'],
  fnb_manager: ['pos', 'stores'],
}

export function partsFor(role: MemberRole, group: boolean): HomePart[] | null {
  return (group ? GROUP_PARTS[role] : PARTS[role]) ?? null
}

// "Business date 25 Nov 2026 · as of 07:42", or "3 hotels · as of 07:42" for All hotels.
export function workBasis(work: HomeWork): string {
  const first = work.hotels[0]
  const at = clock(work.asOf, first?.timeZone ?? 'Africa/Lagos')
  if (work.hotels.length === 1 && first) {
    return `Business date ${formatRateDate(first.businessDate, true)} · as of ${at}`
  }
  return `${plural(work.hotels.length, 'hotel')} · as of ${at}`
}

export function roleView(role: MemberRole, work: HomeWork, now: Date = new Date()): RoleView {
  switch (role) {
    case 'fnb_manager':
      return fnbView(work, now)
    case 'waiter':
      return waiterView(work, now)
    case 'cashier':
      return cashierView(work)
    case 'storekeeper':
      return storesView(work)
    case 'finance':
      return financeView(work)
    case 'hr':
      return peopleView(work)
    case 'revenue_manager':
    case 'sales':
      return bookingsView(work)
    case 'front_desk':
      return deskView(work)
    case 'owner':
    case 'viewer':
    case 'group_admin':
    case 'general_manager':
      return work.setup ? setupView(work) : hotelLeadView(work)
    default:
      return view({})
  }
}
