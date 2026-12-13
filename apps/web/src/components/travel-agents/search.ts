// What the Travel agents pages keep in the address (the URL holds the state), read by hand in the
// routes (bundle-budget.json): the list's segment, search, page and New travel agent sheet; the
// agent page's booking filters, page and open sheet.
// Types only: a value from @vento/shared would pull the whole package into the first page.
import type { ReservationStatus } from '@vento/shared'

// The same list as RESERVATION_STATUSES; the type check below keeps them in step.
const STATUSES = [
  'tentative',
  'confirmed',
  'checked_in',
  'checked_out',
  'cancelled',
  'no_show',
] as const satisfies readonly ReservationStatus[]
type Missing = Exclude<ReservationStatus, (typeof STATUSES)[number]>
const allStatuses: Missing extends never ? true : never = true

export type AgentsSearch = {
  segment?: 'archived' | undefined
  q?: string | undefined
  page?: number | undefined
  sheet?: 'new' | undefined
}

export type AgentSearch = {
  status?: ReservationStatus | undefined
  from?: string | undefined
  to?: string | undefined
  page?: number | undefined
  sheet?: 'edit' | undefined
}

export type OnSearch<T> = (patch: Partial<T>, options?: { push?: boolean }) => void

const pageOf = (value: unknown) => {
  const page = Number(value)
  return Number.isInteger(page) && page > 1 ? page : undefined
}
const dateOf = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined

export function readAgentsSearch(search: Record<string, unknown>): AgentsSearch {
  return {
    segment: search.segment === 'archived' ? 'archived' : undefined,
    q: typeof search.q === 'string' && search.q.trim() ? search.q.slice(0, 120) : undefined,
    page: pageOf(search.page),
    sheet: search.sheet === 'new' ? 'new' : undefined,
  }
}

export function readAgentSearch(search: Record<string, unknown>): AgentSearch {
  return {
    status: allStatuses ? STATUSES.find((s) => s === search.status) : undefined,
    from: dateOf(search.from),
    to: dateOf(search.to),
    page: pageOf(search.page),
    sheet: search.sheet === 'edit' ? 'edit' : undefined,
  }
}
