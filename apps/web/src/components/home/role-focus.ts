// What each role's Home is called and the actions they reach for first (designs: GMHome for a
// hotel, ExecHome for the group). Front desk and the people who run a hotel lead with their day
// (`live`); housekeeping, the room attendant and maintenance with their own screens' reads (Stage 2
// brick 13); every other role with its own Home from home.work (Stage 5 role homes).
import type { MemberRole, Permission } from '@vento/shared'
import {
  Ban,
  CalendarOff,
  CalendarPlus,
  ChartGantt,
  ClipboardCheck,
  ClipboardList,
  DoorOpen,
  Landmark,
  type LucideIcon,
  MoonStar,
  Package,
  Percent,
  SprayCan,
  UserCheck,
  Users,
  UtensilsCrossed,
  Wallet,
  Wrench,
} from 'lucide-react'
import type { ModulePath } from '@/lib/navigation'

export type QuickAction = {
  label: string
  icon: LucideIcon
  to: ModulePath
  // Opens the module's New sheet (New reservation), or the walk-in page (brick 8).
  sheet?: 'new' | 'walk-in'
  needs?: Permission
}

export type RoleFocus = {
  // The job, as the banner names it: "Front desk · Kora Victoria Island".
  job: string
  // Heading over the figures for one hotel.
  today: (hotel: string) => string
  actions: QuickAction[]
  // Real figures from one summary endpoint (Stage 1 close-out): front desk's day, or the hotel
  // today for those who run it. Brick 13: the room status board's, My rooms' and the maintenance
  // board's reads. Every other role's Home comes from home.work (components/role-home).
  live?: 'desk' | 'hotel' | 'housekeeping' | 'attendant' | 'maintenance'
}

const NEW_RESERVATION: QuickAction = {
  label: 'New reservation',
  icon: CalendarPlus,
  to: '/reservations',
  sheet: 'new',
  needs: 'reservation.manage',
}
const WALK_IN: QuickAction = {
  label: 'Walk-in',
  icon: DoorOpen,
  to: '/front-desk',
  sheet: 'walk-in',
  needs: 'stay.check_in',
}
const TAPE_CHART: QuickAction = { label: 'Tape chart', icon: ChartGantt, to: '/tape-chart' }
const RESTAURANT: QuickAction = { label: 'Open a bill', icon: UtensilsCrossed, to: '/restaurant' }

const HOTEL_LEAD: RoleFocus = {
  job: 'General manager',
  today: (hotel) => `Today at ${hotel}`,
  actions: [NEW_RESERVATION, WALK_IN, TAPE_CHART],
  live: 'hotel',
}

const FOCUS: Record<MemberRole, RoleFocus> = {
  owner: { ...HOTEL_LEAD, job: 'Owner' },
  group_admin: { ...HOTEL_LEAD, job: 'Group admin' },
  general_manager: HOTEL_LEAD,
  viewer: { ...HOTEL_LEAD, job: 'Viewer', actions: [] },
  revenue_manager: {
    job: 'Revenue',
    today: (hotel) => `Bookings at ${hotel}`,
    actions: [
      { label: 'Rates & channels', icon: Percent, to: '/rates' },
      NEW_RESERVATION,
      TAPE_CHART,
    ],
  },
  sales: {
    job: 'Sales',
    today: (hotel) => `Sales at ${hotel}`,
    actions: [{ label: 'Guests & sales', icon: Users, to: '/guests' }, NEW_RESERVATION],
  },
  front_desk: {
    job: 'Front desk',
    today: (hotel) => `Today at ${hotel}`,
    actions: [NEW_RESERVATION, WALK_IN, TAPE_CHART],
    live: 'desk',
  },
  fnb_manager: {
    job: 'Restaurant & bar',
    today: (hotel) => `Restaurant & bar at ${hotel}`,
    actions: [
      RESTAURANT,
      { label: 'Requisitions', icon: ClipboardList, to: '/stores/requisitions' },
    ],
  },
  cashier: {
    job: 'Cashier',
    today: () => 'Your shift',
    // Payments start with a shift; the hero says so too.
    actions: [{ label: 'Open shift', icon: Wallet, to: '/cash' }],
  },
  waiter: {
    job: 'Restaurant & bar',
    today: () => 'Your tables',
    actions: [RESTAURANT],
  },
  housekeeping_supervisor: {
    job: 'Housekeeping',
    today: (hotel) => `Housekeeping at ${hotel}`,
    actions: [
      { label: 'Room status', icon: SprayCan, to: '/housekeeping' },
      { label: 'Inspect', icon: ClipboardCheck, to: '/inspections' },
      { label: 'Work orders', icon: Wrench, to: '/maintenance' },
    ],
    live: 'housekeeping',
  },
  room_attendant: {
    job: 'Housekeeping',
    today: () => 'Your rooms today',
    actions: [{ label: 'My rooms', icon: SprayCan, to: '/my-rooms' }],
    live: 'attendant',
  },
  maintenance: {
    job: 'Maintenance',
    today: (hotel) => `Maintenance at ${hotel}`,
    actions: [{ label: 'Work orders', icon: Wrench, to: '/maintenance' }],
    live: 'maintenance',
  },
  storekeeper: {
    job: 'Stores',
    today: (hotel) => `Stores at ${hotel}`,
    actions: [
      { label: 'Requisitions', icon: ClipboardList, to: '/stores/requisitions' },
      { label: 'Stores', icon: Package, to: '/stores' },
    ],
  },
  finance: {
    job: 'Finance',
    today: (hotel) => `Finance at ${hotel}`,
    actions: [
      { label: 'Finance', icon: Landmark, to: '/finance' },
      { label: 'Night audit', icon: MoonStar, to: '/night-audit' },
      { label: 'Leakage', icon: Ban, to: '/leakage' },
    ],
  },
  hr: {
    job: 'People',
    today: (hotel) => `People at ${hotel}`,
    actions: [
      { label: 'Employees', icon: Users, to: '/employees' },
      { label: 'Attendance', icon: UserCheck, to: '/attendance' },
      { label: 'Leave', icon: CalendarOff, to: '/leave' },
    ],
  },
}

export function roleFocus(role: MemberRole): RoleFocus {
  return FOCUS[role]
}
