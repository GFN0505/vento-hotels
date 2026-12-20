// The shapes every role's Home is drawn from (role-model.ts), and the small helpers the views share.
import { formatRateDate } from '@vento/shared'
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

type Link = { to: string; search?: Record<string, string> | undefined }

export type RoleTile = Link & {
  key: string
  icon: RoleIcon
  label: string
  value: string
  context: string
  tone: Tone
}

export type Hero = RoleTile & {
  progress?: { done: number; of: number; label: string } | undefined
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
  tiles: RoleTile[]
  needs: Need[]
  list: { heading: string; rows: Row[] } | null
}

export const shortDate = (date: string) => formatRateDate(date, false)
export const minutesSince = (at: string, now: Date) =>
  Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 60_000))
export const age = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`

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
  tiles: [],
  needs: [],
  list: null,
  ...parts,
})

export const approvalsTile = (n: number): RoleTile => ({
  key: 'approvals',
  icon: 'approvals',
  label: 'Approvals waiting',
  value: String(n),
  context: n === 0 ? 'Nothing waiting on you' : 'Waiting on you',
  tone: n > 0 ? 'amber' : 'slate',
  to: '/approvals',
})
