// One travel agent (Stage 4 brick 10): its details, linked plans and bookings. The booking filters,
// page and the open sheet live in the URL. The bookings follow the hotel switch.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { AgentPage } from '@/components/travel-agents/agent-page'
import { type AgentSearch, type OnSearch, readAgentSearch } from '@/components/travel-agents/search'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/guests/agents/$agentId')({
  beforeLoad: ({ params }) => knownIds(params.agentId),
  staticData: { title: 'Travel agent' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readAgentSearch,
  component: AgentRoute,
})

function AgentRoute() {
  const { agentId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnSearch<AgentSearch> = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <AgentPage agentId={agentId} search={search} onSearch={onSearch} />
}
