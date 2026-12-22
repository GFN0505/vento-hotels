// The shapes every role's Home is drawn from (role-model.ts), and the small helpers the views share.
import { calendarDateIn, formatRateDate, type HomeWork, workOrderAge } from '@vento/shared'
import { plural } from '../home/figures-model'

export type Tone = 'violet' | 'emerald' | 'blue' | 'amber' | 'slate'
export type RoleIcon =
  | 'arrivals'
  | 'ready'
  | 'balance'
  | 'bills'
  | 'covers'
  | 'tickets'
  | 'unavailable'
  | 'voids'
  | 'requisitions'
  | 'deliveries'
  | 'reorder'
  | 'counts'
  | 'shift'
  | 'payments'
  | 'audit'
  | 'unmatched'
  | 'shifts'
  | 'approvals'
  | 'staff'
  | 'leave'
  | 'payroll'
  | 'bookings'
  | 'inHouse'
  | 'roomsLeft'
  | 'invites'
  | 'devices'
  | 'hotels'
  | 'modules'
  | 'departures'
  | 'exceptions'

type Link = { to: string; search?: Record<string, string> | undefined }

export type RoleTile = Link & {
  key: string
  icon: RoleIcon
  label: string
  value: string
  context: string
  tone: Tone
}

export type Progress = { done: number; of: number; label: string }

// One of the hero's three figures (the GM's arrivals, departures and in house), each its own link.
export type HeroPart = Link & {
  key: string
  label: string
  value: string
  context: string
  progress?: Progress | undefined
}

export type Hero = RoleTile & {
  progress?: Progress | undefined
  // The GM's hero: three figures side by side instead of one.
  parts?: HeroPart[] | undefined
  // A button on the hero (the cashier's Open shift).
  action?: { label: string; to: string } | undefined
}

export type Need = Link & { key: string; tone: 'amber' | 'blue'; title: string; detail: string }

export type Row = Link & {
  key: string
  label: string
  value: string
  detail: string
  tone?: Tone | undefined
}

export type RoleView = {
  hero: Hero | null
  // At most four, after Needs you now.
  tiles: RoleTile[]
  needs: Need[]
  list: { heading: string; rows: Row[] } | null
}

export const MAX_TILES = 4

export const shortDate = (date: string) => formatRateDate(date, false)
export const minutesSince = (at: string, now: Date) =>
  Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 60_000))
// "45 min", "1 h 10 min", "3 days": the app's way of saying how long something has been open.
export const ageSince = (at: string, now: Date) => workOrderAge(at, now)

export function monthName(month: string): string {
  return new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  )
}

export const approvalsNeed = (n: number): Need[] =>
  n > 0
    ? [
        {
          key: 'approvals',
          tone: 'amber',
          title: `${plural(n, 'approval')} waiting on you`,
          detail: 'Answer them so the desk and the floor can carry on.',
          to: '/approvals',
        },
      ]
    : []

export const view = (parts: Partial<RoleView>): RoleView => ({
  hero: null,
  needs: [],
  list: null,
  ...parts,
  tiles: (parts.tiles ?? []).slice(0, MAX_TILES),
})

// A hotel whose business date is behind the calendar: night audit hasn't moved it on.
export function behindNeeds(work: HomeWork, now: Date): Need[] {
  const many = work.hotels.length > 1
  return work.hotels
    .filter((hotel) => hotel.businessDate < calendarDateIn(hotel.timeZone, now))
    .map((hotel) => ({
      key: `behind-${hotel.id}`,
      tone: 'amber' as const,
      title: `Business date is behind${many ? ` at ${hotel.name}` : ''}`,
      detail: `It's still ${shortDate(hotel.businessDate)} while the calendar says ${shortDate(calendarDateIn(hotel.timeZone, now))}. Night audit moves it forward.`,
      to: '/night-audit',
      search: { hotel: hotel.id },
    }))
}

// Invites not accepted, live hotels without a shared device, and nobody but the owner yet: for
// the people who run the setup.
export function setupNeeds(work: HomeWork): Need[] {
  const setup = work.setup
  if (!setup) return []
  const needs: Need[] = []
  if (setup.members === 1) {
    needs.push({
      key: 'team',
      tone: 'blue',
      title: 'Just you so far',
      detail: 'Invite your managers and staff, each with their own role and hotels.',
      to: '/settings/members',
    })
  }
  if (setup.invitesPending > 0) {
    needs.push({
      key: 'invites',
      tone: 'blue',
      title: `${plural(setup.invitesPending, 'invite')} not accepted yet`,
      detail: 'You can resend or cancel from the team list.',
      to: '/settings/members',
    })
  }
  if (setup.devicesQuiet > 0) {
    needs.push({
      key: 'quiet',
      tone: 'blue',
      title: `${plural(setup.devicesQuiet, 'device')} not seen for a day`,
      detail: 'Check it is on and connected, or remove it.',
      to: '/settings/devices',
    })
  }
  const [first, ...more] = setup.hotelsWithoutDevices
  if (first) {
    needs.push({
      key: 'devices',
      tone: 'blue',
      title:
        more.length === 0
          ? `No shared devices${work.hotels.length > 1 ? ` at ${first.name}` : ''}`
          : `${setup.hotelsWithoutDevices.length} hotels have no shared devices`,
      detail: 'Front desk, restaurant and housekeeping staff sign in with a PIN on one.',
      to: '/settings/devices',
      search: { hotel: first.id },
    })
  }
  return needs
}

export const approvalsTile = (n: number): RoleTile => ({
  key: 'approvals',
  icon: 'approvals',
  label: 'Approvals waiting',
  value: String(n),
  context: n === 0 ? 'Nothing waiting on you' : 'Waiting on you',
  tone: n > 0 ? 'amber' : 'slate',
  to: '/approvals',
})
