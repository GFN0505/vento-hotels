// Count a store (Stage 5 brick 9): the blind sheet, then its result (?countId=), so Back on the
// phone returns to the store and a result can be opened again from the store's counts.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { CountPage } from '@/components/stores/count-page'
import { knownIds } from '@/lib/known-id'

type Search = { countId?: string }

export const Route = createFileRoute('/_app/stores/$storeId/count')({
  beforeLoad: ({ params }) => knownIds(params.storeId),
  staticData: { title: 'Count' },
  validateSearch: (search: Record<string, unknown>): Search =>
    typeof search.countId === 'string' && /^[0-9a-f-]{36}$/i.test(search.countId)
      ? { countId: search.countId }
      : {},
  component: CountRoute,
})

function CountRoute() {
  const { storeId } = Route.useParams()
  const { countId } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <CountPage
      storeId={storeId}
      countId={countId}
      onCount={(next) =>
        void navigate({ search: next ? { countId: next } : {}, replace: true, resetScroll: true })
      }
    />
  )
}
