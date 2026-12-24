// One purchase order (Stage 5 brick 10): its lines, receipts and actions. The open dialog (Send,
// Cancel order, Close order) lives in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { OrderPage } from '@/components/purchase-orders/order-page'
import { type OrderSearch, readOrderSearch } from '@/components/purchase-orders/search'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/stores/orders/$orderId/')({
  beforeLoad: ({ params }) => knownIds(params.orderId),
  staticData: { title: 'Purchase order' },
  validateSearch: readOrderSearch,
  component: OrderRoute,
})

function OrderRoute() {
  const { orderId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch = useCallback(
    (patch: OrderSearch, push?: boolean) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <OrderPage orderId={orderId} search={search} onSearch={onSearch} />
}
