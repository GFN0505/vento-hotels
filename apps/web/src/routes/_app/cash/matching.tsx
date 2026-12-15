// Payment matching (design #34 Cash › matching; spec: docs/specs/stage-1-payment-matching.md): a
// hotel page under Cash. The segment, the page and the search live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { MatchingPage } from '@/components/matching/matching-page'
import { type MatchingSearch, SEGMENTS } from '@/components/matching/search'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): MatchingSearch {
  const page = Number(search.page)
  const segment = SEGMENTS.filter((s) => s !== 'lines').find((s) => s === search.segment)
  const q = typeof search.q === 'string' && search.q.trim() ? search.q.slice(0, 60) : undefined
  const day = (value: unknown) =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined
  return {
    from: day(search.from),
    to: day(search.to),
    segment,
    done:
      segment === 'money_out' && (search.done === true || search.done === 'true')
        ? true
        : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
    q,
  }
}

export const Route = createFileRoute('/_app/cash/matching')({
  staticData: { title: 'Matching' },
  validateSearch: readSearch,
  component: MatchingRoute,
})

function MatchingRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <MatchingPage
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
