// New order (Stage 5 brick 10). From a store's item below its reorder level, the store and the item
// come filled (?storeId=&itemId=, the store item).
import { createFileRoute } from '@tanstack/react-router'
import { OrderForm } from '@/components/purchase-orders/order-form'
import { readNewOrderSearch } from '@/components/purchase-orders/search'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'

export const Route = createFileRoute('/_app/stores/orders/new')({
  staticData: { title: 'New order' },
  validateSearch: readNewOrderSearch,
  component: NewOrderRoute,
})

function NewOrderRoute() {
  useScopedTitle('New order')
  const search = Route.useSearch()
  const { scope } = useProperty()
  if (scope?.kind !== 'hotel') {
    return <PickHotel title="Each hotel orders for its own stores. Pick a hotel." />
  }
  // Keyed by hotel: switching hotels starts a fresh order with that hotel's stores.
  return <OrderForm key={scope.hotel.id} propertyId={scope.hotel.id} preset={search} />
}
