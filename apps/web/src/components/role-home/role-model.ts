// Every role's Home from `home.work` (spec: docs/specs/stage-5-role-homes-polish.md), kept pure so
// the words are unit-tested. Each Home answers one question: a hero figure top left with its
// progress or comparison, a few supporting tiles, what needs the person now, and one list. Counts
// and today's work only (money totals stay in Finance, room performance in Analytics). A part the
// server left out (switched off, or a list the person can't open) leaves its tiles out too.
import type { HomePart, HomeWork, MemberRole } from '@vento/shared'
import { formatRateDate } from '@vento/shared'
import { clock, plural } from '../home/figures-model'
import { financeView, storesView } from './back-views'
import { deskView, groupLeadView, hotelLeadView } from './desk-views'
import { type RoleView, view } from './model-kit'
import { bookingsView, peopleView, setupView } from './people-views'
import { cashierView, fnbView, waiterView } from './pos-views'

export type { Hero, Need, RoleIcon, RoleTile, RoleView, Row, Tone } from './model-kit'

// What each role's Home asks for at one hotel. Housekeeping, the attendant and maintenance have
// their own Homes from their screens' reads and aren't here.
const LEAD: HomePart[] = ['desk', 'hotel', 'pos', 'people', 'stores', 'setup']
const PARTS: Partial<Record<MemberRole, HomePart[]>> = {
  owner: LEAD,
  viewer: LEAD,
  group_admin: LEAD,
  general_manager: LEAD,
  front_desk: ['desk', 'hotel', 'cashier'],
  revenue_manager: ['bookings'],
  sales: ['bookings'],
  fnb_manager: ['pos', 'stores'],
  waiter: ['myTables'],
  cashier: ['cashier'],
  storekeeper: ['stores'],
  finance: ['finance'],
  hr: ['people'],
}

// All hotels: the owner, viewer and group admin get what needs them across the group (night audits,
// shifts with a difference, setup); finance, HR, revenue, stores and F&B add their hotels up.
const GROUP_PARTS: Partial<Record<MemberRole, HomePart[]>> = {
  owner: ['finance', 'setup'],
  viewer: ['finance'],
  group_admin: ['finance', 'setup'],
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

export function roleView(
  role: MemberRole,
  work: HomeWork,
  now: Date = new Date(),
  group = false,
): RoleView {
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
      return deskView(work, now)
    case 'group_admin':
      return group ? withSetup(groupLeadView(work, now), work) : hotelLeadView(work, now)
    case 'owner':
    case 'viewer':
    case 'general_manager':
      return group ? groupLeadView(work, now) : hotelLeadView(work, now)
    default:
      return view({})
  }
}

// The group admin's All hotels: setup health as tiles beside what needs them.
function withSetup(base: RoleView, work: HomeWork): RoleView {
  return work.setup ? { ...base, tiles: setupView(work).tiles } : base
}
