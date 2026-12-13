// The Guests list's address (filter, search, page), read by hand in the route (bundle-budget.json).
export const GUEST_VIEWS = ['all', 'vip', 'blacklisted', 'duplicates'] as const
export type GuestView = (typeof GUEST_VIEWS)[number]

export type GuestsSearch = {
  view?: GuestView | undefined
  q?: string | undefined
  page?: number | undefined
}
export type OnGuestsSearch = (patch: Partial<GuestsSearch>, options?: { push?: boolean }) => void

export function readGuestsSearch(search: Record<string, unknown>): GuestsSearch {
  const page = Number(search.page)
  const view = GUEST_VIEWS.find((v) => v === search.view)
  return {
    view: view === 'all' ? undefined : view,
    q: typeof search.q === 'string' && search.q.trim() ? search.q.slice(0, 120) : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
  }
}
