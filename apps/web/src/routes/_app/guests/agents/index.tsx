// Guests › Travel agents (Stage 4 brick 10): the group's agencies. Segment, search, page and the
// New travel agent sheet live in the URL, so the list can be shared and the back button works.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { AgentsPage } from '@/components/travel-agents/agents-page'
import {
  type AgentsSearch,
  type OnSearch,
  readAgentsSearch,
} from '@/components/travel-agents/search'

export const Route = createFileRoute('/_app/guests/agents/')({
  staticData: { title: 'Travel agents' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readAgentsSearch,
  component: AgentsRoute,
})

function AgentsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnSearch<AgentsSearch> = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <AgentsPage search={search} onSearch={onSearch} />
}
