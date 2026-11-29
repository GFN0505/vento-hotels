// Deposits held (design #34, spec "Deposits held"): a hotel page under Cash. The pill and the page
// live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { DepositsPage, type DepositsSearch } from '@/components/cash/deposits-page'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): DepositsSearch {
  const page = Number(search.page)
  return {
    segment: search.segment === 'decision' ? 'decision' : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
  }
}

export const Route = createFileRoute('/_app/cash/deposits')({
  staticData: { title: 'Deposits held' },
  validateSearch: readSearch,
  component: DepositsRoute,
})

function DepositsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <DepositsPage
      search={search}
      onSearch={(patch) =>
        void navigate({
          search: (prev) => ({ ...prev, ...patch }),
          replace: true,
          resetScroll: false,
        })
      }
    />
  )
}
