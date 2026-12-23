// The app's menu, as in the approved design (Shell components · Sidebar): every module, grouped,
// with the feature switch it ships behind (decision 0021) and the roles that use it day to day.
// Owners and group admins see everything. When a module's own permissions arrive, its entry lists
// them in `needs`; the API is what enforces access, not this list.
import type { Feature, MemberRole, Permission } from '@vento/shared'
import {
  BedDouble,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ChartColumn,
  ChartGantt,
  ChartNoAxesColumn,
  ClipboardCheck,
  Clock,
  House,
  IdCard,
  Landmark,
  ListChecks,
  type LucideIcon,
  MessageCircle,
  Moon,
  Package,
  PackageSearch,
  ShieldCheck,
  Sparkles,
  Tag,
  Users,
  UtensilsCrossed,
  Wallet,
  Wrench,
} from 'lucide-react'

export type ModulePath =
  | '/reservations'
  | '/tape-chart'
  | '/front-desk'
  | '/cash'
  | '/night-audit'
  | '/reports'
  | '/corporate'
  | '/guests'
  | '/inbox'
  | '/rates'
  | '/housekeeping'
  | '/my-rooms'
  | '/inspections'
  | '/room-checks'
  | '/lost-and-found'
  | '/maintenance'
  | '/maintenance/power'
  | '/restaurant'
  | '/stores'
  | '/stores/requisitions'
  | '/finance'
  | '/employees'
  | '/roster'
  | '/attendance'
  | '/leave'
  | '/analytics'
  | '/leakage'

export type ModuleEntry = {
  to: ModulePath
  label: string
  // A few words for Home's workspace card.
  tagline: string
  icon: LucideIcon
  feature: Feature
  // Roles besides owner and group admin who use it.
  roles: readonly MemberRole[]
  // Once built: visible to anyone whose role has ANY of these permissions (instead of `roles`).
  needs?: readonly Permission[]
  // Where the link goes for someone without `unless` (any of them, given a list), e.g. a
  // power-log-only role's Maintenance, or a head of department who only raises requisitions.
  landing?: { to: ModulePath; unless: Permission | readonly Permission[] }
  // A staff "doing" screen (an attendant's rooms, the POS) left out of the owner's own menu (spec:
  // stage-5-finance-home, "Owner's menu"); she still opens it by address or Preview as role.
  staffWork?: true
  // Release-plan stage that builds it (docs/PRODUCT.md), shown until it ships.
  stage: number
  // One line on what it's for, shown on the page until it ships.
  about: string
}

export type NavGroup = { label?: string; entries: readonly ModuleEntry[] }

const FRONT_DESK_TEAM: readonly MemberRole[] = ['general_manager', 'front_desk']

export const MODULES: readonly NavGroup[] = [
  {
    label: 'Front office',
    entries: [
      {
        to: '/reservations',
        tagline: 'Bookings, deposits and no-shows',
        label: 'Reservations',
        icon: CalendarDays,
        feature: 'front_desk',
        roles: [...FRONT_DESK_TEAM, 'revenue_manager', 'sales'],
        // Making bookings, or reading them (finance and the night auditor, read-only): the same
        // list as RESERVATION_READERS in @vento/shared, written out so the menu loads without it.
        needs: ['reservation.manage', 'night_audit.run', 'leakage.view'],
        stage: 1,
        about: 'Every booking in one list: new, modify, cancel, no-show, deposits.',
      },
      {
        to: '/tape-chart',
        tagline: 'Rooms by night at a glance',
        label: 'Tape chart',
        icon: ChartGantt,
        feature: 'front_desk',
        roles: [
          ...FRONT_DESK_TEAM,
          'revenue_manager',
          'housekeeping_supervisor',
          'room_attendant',
          'maintenance',
        ],
        // Reservation readers, and housekeeping and maintenance through their room permissions:
        // TAPE_CHART_READERS in @vento/shared, written out so the menu loads without it.
        needs: [
          'reservation.manage',
          'night_audit.run',
          'leakage.view',
          'room.status',
          'room.out_of_order',
        ],
        stage: 1,
        about: 'Rooms by night at a glance: drag to move a stay, see what sells.',
      },
      {
        to: '/front-desk',
        tagline: 'Arrivals, check-in and folios',
        label: 'Front desk',
        icon: BedDouble,
        feature: 'front_desk',
        roles: FRONT_DESK_TEAM,
        // Reservation readers (RESERVATION_READERS), written out so the menu loads without it.
        needs: ['reservation.manage', 'night_audit.run', 'leakage.view'],
        stage: 1,
        about: "Today's arrivals and departures, check-in, walk-ins, folios and cashier shifts.",
      },
      {
        to: '/cash',
        tagline: 'Cashier shifts and deposits held',
        label: 'Cash',
        icon: Wallet,
        feature: 'front_desk',
        roles: [...FRONT_DESK_TEAM, 'cashier', 'fnb_manager', 'finance'],
        // Running a shift, or reading every shift of a hotel (managers and finance).
        needs: ['cashier_shift.operate', 'leakage.view'],
        stage: 1,
        about:
          'Open a cashier shift with a counted float, count blind and close it; see deposits held and decide cancelled ones.',
      },
      {
        to: '/night-audit',
        tagline: 'Close the day, post room and tax',
        label: 'Night audit',
        icon: Moon,
        feature: 'front_desk',
        roles: [...FRONT_DESK_TEAM, 'finance'],
        // Running it, or reading it (managers and finance).
        needs: ['night_audit.run', 'leakage.view'],
        stage: 1,
        about:
          "Close the hotel's day: decide no-shows, post every room night with its taxes once, file the figures and move the business date.",
      },
      {
        to: '/reports',
        tagline: 'Flash, register, revenue and more',
        label: 'Reports',
        icon: ChartNoAxesColumn,
        feature: 'front_desk',
        roles: [...FRONT_DESK_TEAM, 'revenue_manager', 'finance', 'cashier'],
        // Anyone who can open at least one report (REPORTS in @vento/shared lists each report's
        // readers), written out so the menu loads without it.
        needs: [
          'reservation.manage',
          'night_audit.run',
          'leakage.view',
          'guest_register.export',
          'payment.take',
          'rates.edit',
          'cashier_shift.operate',
          'corporate.manage',
          'corporate.credit',
          'city_ledger.receive',
          'ledger.view',
        ],
        stage: 1,
        about:
          "The manager's flash, the guest register, arrivals, revenue, taxes, deposits, ageing, shifts, no-shows and discounts: one layout, print or Excel.",
      },
      {
        to: '/corporate',
        tagline: 'Company rates, credit and what each owes',
        label: 'Corporate accounts',
        icon: Landmark,
        feature: 'front_desk',
        roles: [...FRONT_DESK_TEAM, 'revenue_manager', 'sales', 'finance'],
        // CORPORATE_READERS in @vento/shared (reservation readers, the people who manage accounts
        // or settle to them, and the owner's report), written out so the menu loads without it.
        needs: [
          'reservation.manage',
          'night_audit.run',
          'leakage.view',
          'corporate.manage',
          'city_ledger.settle',
        ],
        stage: 1,
        about:
          "Each company's negotiated rates, credit limit and terms, invoices and what it owes.",
      },
      {
        to: '/guests',
        tagline: 'Guests, companies and groups',
        label: 'Guests & sales',
        icon: Users,
        feature: 'guests_sales',
        roles: [...FRONT_DESK_TEAM, 'sales', 'revenue_manager'],
        // Messages (brick 3): its log comes with reading reservations, its templates with
        // guest_messages.setup. Travel agents (brick 10): the corporate accounts' readers.
        needs: [
          'reservation.manage',
          'night_audit.run',
          'leakage.view',
          'guest_messages.setup',
          'corporate.manage',
          'city_ledger.settle',
        ],
        stage: 4,
        about: 'Guest profiles, companies with credit, travel agents, groups and events.',
      },
      {
        to: '/inbox',
        tagline: 'WhatsApp chats with guests',
        label: 'Guest inbox',
        icon: MessageCircle,
        feature: 'booking_engine',
        roles: [...FRONT_DESK_TEAM, 'sales', 'revenue_manager'],
        needs: ['inbox.answer'],
        stage: 4,
        about: "Every WhatsApp chat with the hotel's number: answer, assign and book from it.",
      },
    ],
  },
  {
    label: 'Revenue',
    entries: [
      {
        to: '/rates',
        tagline: 'Rooms, rates, booking engine and OTAs',
        label: 'Rates & channels',
        icon: Tag,
        // Rooms (rooms.setup), rate plans and the rate calendar (rates.edit, and read-only for
        // reservation.manage so the front desk can quote by phone); /rates opens the first tab a
        // member can see. Channels get their own booking_engine gate.
        feature: 'front_desk',
        roles: ['general_manager', 'revenue_manager'],
        needs: ['rooms.setup', 'rates.edit', 'reservation.manage'],
        stage: 1,
        about: 'Rooms, rate plans, restrictions, your booking engine and the OTAs, in one place.',
      },
    ],
  },
  {
    label: 'Operations',
    entries: [
      {
        to: '/housekeeping',
        tagline: 'Room status and inspections',
        label: 'Housekeeping',
        icon: Sparkles,
        feature: 'housekeeping',
        roles: ['general_manager', 'housekeeping_supervisor', 'room_attendant', 'front_desk'],
        // The board's readers (Stage 2 brick 1): TAPE_CHART_READERS in @vento/shared, written out so
        // the menu loads without it.
        needs: [
          'reservation.manage',
          'night_audit.run',
          'leakage.view',
          'room.status',
          'room.out_of_order',
        ],
        stage: 2,
        about: 'Room status board, attendant assignments, inspections and minibar.',
      },
      {
        to: '/my-rooms',
        label: 'My rooms',
        tagline: 'Your rooms for the shift, in order',
        icon: ListChecks,
        feature: 'housekeeping',
        roles: ['housekeeping_supervisor', 'room_attendant'],
        // Stage 2 brick 3: Start, Done and Do not disturb on your own rooms.
        needs: ['housekeeping.clean'],
        staffWork: true,
        stage: 2,
        about:
          'Your rooms for the shift in order, with the checklist, Start and Done, even offline.',
      },
      {
        to: '/inspections',
        label: 'Inspections',
        tagline: 'Pass rooms or send them back',
        icon: ClipboardCheck,
        feature: 'housekeeping',
        roles: ['general_manager', 'housekeeping_supervisor'],
        // Stage 2 brick 4: pass a cleaned room or send it back with notes.
        needs: ['housekeeping.inspect'],
        staffWork: true,
        stage: 2,
        about: 'Rooms your attendants finished, to pass or send back with notes, even offline.',
      },
      {
        to: '/room-checks',
        label: 'Room checks',
        tagline: 'Walk a floor, mark each room',
        icon: ClipboardCheck,
        feature: 'housekeeping',
        roles: ['housekeeping_supervisor', 'room_attendant'],
        // Stage 2 brick 8: Occupied or Vacant for each room at the hotel's check times.
        needs: ['room_check.do'],
        staffWork: true,
        stage: 2,
        about:
          'Walk your floor at the check times and mark each room occupied or vacant, even offline.',
      },
      {
        to: '/lost-and-found',
        label: 'Lost and found',
        tagline: 'Found items, kept and returned',
        icon: PackageSearch,
        feature: 'housekeeping',
        roles: ['general_manager', 'housekeeping_supervisor', 'room_attendant', 'front_desk'],
        // Stage 2 brick 11: log found items (anyone who reports faults) and manage them.
        needs: ['lost_found.log', 'lost_found.manage'],
        staffWork: true,
        stage: 2,
        about: 'Found items with their photo, room and storage place, until returned or disposed.',
      },
      {
        to: '/maintenance',
        tagline: 'Work orders and out-of-order rooms',
        label: 'Maintenance',
        icon: Wrench,
        feature: 'housekeeping',
        roles: ['general_manager', 'maintenance'],
        // Stage 2 brick 7: the work orders board; brick 12: Assets & power (the power log).
        needs: ['work_order.manage', 'power_log.manage', 'power_log.view'],
        // Without the board, the link opens Assets & power.
        landing: { to: '/maintenance/power', unless: 'work_order.manage' },
        stage: 2,
        about: 'Work orders, out-of-order rooms, and the power and diesel log.',
      },
      {
        to: '/restaurant',
        tagline: 'Orders, tickets and bills to rooms',
        label: 'Restaurant & bar',
        icon: UtensilsCrossed,
        feature: 'restaurant_pos',
        roles: ['general_manager', 'fnb_manager', 'cashier', 'waiter'],
        // Setting up the menu (Stage 3 brick 1), or taking orders (brick 2): POS_MENU_READERS in
        // @vento/shared, written out so the menu loads without it.
        needs: ['pos.setup', 'pos.order', 'pos.post_to_room', 'pos.void_before_send'],
        staffWork: true,
        stage: 3,
        about: 'Orders, kitchen tickets, bills to rooms, voids and comps, even offline.',
      },
      {
        to: '/stores',
        tagline: 'Stock, purchasing and counts',
        label: 'Stores',
        icon: Package,
        feature: 'inventory',
        roles: [
          'general_manager',
          'storekeeper',
          'fnb_manager',
          'finance',
          'housekeeping_supervisor',
          'maintenance',
        ],
        // Stage 5 brick 9: whoever sets up, counts or approves counts, and finance (STORE_READERS);
        // brick 11: whoever raises, approves or issues requisitions, or sends stock.
        needs: [
          'stock.setup',
          'stock.count',
          'stock.approve_count',
          'ledger.view',
          'requisition.raise',
          'requisition.approve',
          'stock.issue',
          'stock.transfer',
        ],
        // A head of department who only raises requisitions opens them, not the stores.
        landing: {
          to: '/stores/requisitions',
          unless: ['stock.setup', 'stock.count', 'stock.approve_count', 'ledger.view'],
        },
        stage: 5,
        about: 'Stock, requisitions, purchase orders, receiving and counts.',
      },
    ],
  },
  {
    label: 'Back office',
    entries: [
      {
        to: '/finance',
        tagline: "Sales, costs, cash and what's owed",
        label: 'Finance',
        icon: Landmark,
        feature: 'finance',
        roles: ['general_manager', 'finance', 'storekeeper'],
        // Stage 5 brick 1: the ledger, for whoever may read it; brick 6: bills, suppliers and
        // petty cash for whoever enters, approves or pays them; the finance home: the overview for
        // whoever reads the P&L (a GM without the books).
        needs: [
          'ledger.view',
          'pnl.view',
          'supplier.manage',
          'bill.enter',
          'bill.approve',
          'bill.pay',
          'petty_cash.spend',
        ],
        stage: 5,
        about:
          "Sales, costs, cash and what's owed at a glance, with supplier bills, petty cash and the books behind it.",
      },
      {
        to: '/employees',
        tagline: 'Staff, pay and payroll',
        label: 'Employees',
        icon: IdCard,
        feature: 'hr_payroll',
        roles: ['hr', 'finance'],
        // Stage 5 brick 12: whoever keeps employees or reads their pay; brick 13: payroll runs
        // (Payroll on the Employees page); rosters and leave arrive in later bricks.
        needs: ['employee.manage', 'employee.pay_view'],
        stage: 5,
        about: 'Staff records with pay and bank details, and the monthly payroll with payslips.',
      },
      // Stage 5 brick 14, behind their own switch inside HR & payroll (rosters_attendance): whoever
      // drafts rosters or keeps attendance.
      {
        to: '/roster',
        tagline: 'Who works which shift this week',
        label: 'Roster',
        icon: CalendarRange,
        feature: 'rosters_attendance',
        roles: ['hr', 'general_manager', 'housekeeping_supervisor', 'fnb_manager'],
        needs: ['roster.manage', 'attendance.correct'],
        stage: 5,
        about: "Each department's week of shifts, published to staff.",
      },
      {
        to: '/attendance',
        tagline: 'Who clocked in, late or missing',
        label: 'Attendance',
        icon: Clock,
        feature: 'rosters_attendance',
        roles: ['hr', 'general_manager', 'housekeeping_supervisor', 'fnb_manager'],
        needs: ['roster.manage', 'attendance.correct'],
        stage: 5,
        about: 'Clock-ins against the published roster, with corrections by HR.',
      },
      // Stage 5 brick 16, behind Rosters & attendance: whoever enters or approves leave.
      {
        to: '/leave',
        tagline: 'Who is away, and leave to approve',
        label: 'Leave',
        icon: CalendarCheck,
        feature: 'rosters_attendance',
        roles: ['hr', 'general_manager', 'housekeeping_supervisor', 'fnb_manager'],
        needs: ['leave.enter', 'leave.approve'],
        stage: 5,
        about: 'Leave entered for staff and approved by HR or the GM, with balances.',
      },
      {
        to: '/analytics',
        tagline: 'Occupancy, room prices and the books',
        label: 'Analytics',
        icon: ChartColumn,
        feature: 'analytics',
        roles: ['general_manager', 'revenue_manager', 'finance', 'viewer'],
        // Stage 6 brick 1: whoever may see the group's KPIs.
        needs: ['analytics.view'],
        stage: 6,
        about:
          'Occupancy, average room price, revenue per room and revenue for each hotel and the group, by department and channel, with what is on the books.',
      },
      {
        to: '/leakage',
        tagline: 'Voids, discounts and comps by name',
        label: 'Leakage',
        icon: ShieldCheck,
        feature: 'front_desk',
        roles: ['general_manager', 'finance'],
        // The owner's daily report on screen (brick 16).
        needs: ['leakage.view'],
        stage: 1,
        about: "The owner's daily report: voids, discounts, comps and anything unusual, by name.",
      },
    ],
  },
]

export const HOME_ENTRY = { to: '/' as const, label: 'Home', icon: House }

export const ALL_MODULES: readonly ModuleEntry[] = MODULES.flatMap((group) => group.entries)

export function findModule(path: string): ModuleEntry | undefined {
  return ALL_MODULES.find((entry) => entry.to === path)
}

type Can = (permission: Permission) => boolean

// Whether this role uses the entry. Owners and group admins see every module. Built modules go by
// permission (`can` answers for the role shown, previews included), the rest by role.
const lands = (unless: Permission | readonly Permission[], can: Can): boolean =>
  typeof unless === 'string' ? can(unless) : unless.some(can)

export function roleSees(role: MemberRole, entry: ModuleEntry, can?: Can): boolean {
  if (role === 'owner' || role === 'group_admin') return true
  if (entry.needs && can) return entry.needs.some(can)
  return entry.roles.includes(role)
}

// Roles whose job can span the group, so their Home has an "All hotels" view (design: ExecHome).
// Other roles work in one hotel at a time, even when an owner previews them.
const GROUP_VIEW_ROLES: readonly MemberRole[] = ['owner', 'group_admin', 'finance', 'viewer']

export function spansGroup(role: MemberRole): boolean {
  return GROUP_VIEW_ROLES.includes(role)
}

// The menu for a role and the modules switched on for the group.
export function visibleGroups(
  role: MemberRole,
  has: (feature: Feature) => boolean,
  can?: Can,
): NavGroup[] {
  return MODULES.map((group) => ({
    ...group,
    entries: group.entries
      .filter((entry) => has(entry.feature) && roleSees(role, entry, can))
      // The owner's menu leaves out staff screens; group admins keep everything.
      .filter((entry) => !(role === 'owner' && entry.staffWork))
      .map((entry) =>
        entry.landing && can && !lands(entry.landing.unless, can)
          ? { ...entry, to: entry.landing.to }
          : entry,
      ),
  })).filter((group) => group.entries.length > 0)
}
