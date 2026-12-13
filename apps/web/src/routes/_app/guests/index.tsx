// Guests (Stage 4 brick 9): every guest profile of the group. Filter, search and page live in the
// URL, so the list can be shared and the back button works. Messages sits beside it in the section.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { GuestsPage } from '@/components/guests/guests-page'
import { type OnGuestsSearch, readGuestsSearch } from '@/components/guests/search'

export const Route = createFileRoute('/_app/guests/')({
  staticData: { title: 'Guests' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readGuestsSearch,
  component: GuestsRoute,
})

function GuestsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnGuestsSearch = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <GuestsPage search={search} onSearch={onSearch} />
}
