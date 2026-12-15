// The corporate account list: segment, search, page and the New corporate account sheet live in
// the URL, so the list can be shared and the back button works.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { AccountsPage } from '@/components/corporate/accounts-page'
import type { AccountsSearch, OnSearch } from '@/components/corporate/search'

const SEGMENTS = ['owes', 'over', 'archived'] as const

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): AccountsSearch {
  const page = Number(search.page)
  return {
    segment: SEGMENTS.find((s) => s === search.segment),
    q: typeof search.q === 'string' && search.q.trim() ? search.q.slice(0, 120) : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
    sheet: search.sheet === 'new' ? 'new' : undefined,
  }
}

export const Route = createFileRoute('/_app/corporate/')({
  staticData: { title: 'Corporate accounts' },
  validateSearch: readSearch,
  component: AccountsRoute,
})

function AccountsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnSearch<AccountsSearch> = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
        // Same page: keep the menu it was opened from (lib/via.ts).
        state: true,
      }),
    [navigate],
  )
  return <AccountsPage search={search} onSearch={onSearch} />
}
