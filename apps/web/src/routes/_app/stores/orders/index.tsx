// Stores › Purchase orders (Stage 5 brick 10): the chosen hotel's orders. Status and page live in
// the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { OrdersPage } from '@/components/purchase-orders/orders-page'
import { type OrdersSearch, readOrdersSearch } from '@/components/purchase-orders/search'

export const Route = createFileRoute('/_app/stores/orders/')({
  staticData: { title: 'Purchase orders' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readOrdersSearch,
  component: OrdersRoute,
})

function OrdersRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch = useCallback(
    (patch: OrdersSearch, push?: boolean) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <OrdersPage search={search} onSearch={onSearch} />
}
