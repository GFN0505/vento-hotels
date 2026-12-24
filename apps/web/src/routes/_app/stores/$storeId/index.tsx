// One store (Stage 5 brick 9): its items, levels, value and counts.
import { createFileRoute } from '@tanstack/react-router'
import { StorePage } from '@/components/stores/store-page'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/stores/$storeId/')({
  beforeLoad: ({ params }) => knownIds(params.storeId),
  staticData: { title: 'Store' },
  component: StoreRoute,
})

function StoreRoute() {
  const { storeId } = Route.useParams()
  return <StorePage storeId={storeId} />
}
