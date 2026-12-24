// Edit a draft purchase order (Stage 5 brick 10): only its raiser, only while it is a draft.
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { OrderForm } from '@/components/purchase-orders/order-form'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/stores/orders/$orderId/edit')({
  beforeLoad: ({ params }) => knownIds(params.orderId),
  staticData: { title: 'Edit order' },
  component: EditOrderRoute,
})

function EditOrderRoute() {
  const { orderId } = Route.useParams()
  const order = useQuery(orpc.purchaseOrders.get.queryOptions({ input: { orderId } }))
  useScopedTitle('Edit order')
  if (order.isPending) return <RowsSkeleton rows={6} label="Loading the order" />
  if (!order.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">{problemMessage(order.error)}</p>
        <LoadError onRetry={() => order.refetch()} retrying={order.isFetching} />
      </div>
    )
  }
  if (!order.data.can.edit) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">Only a draft can be changed, by whoever raised it.</p>
        <Link to="/stores/orders/$orderId" params={{ orderId }} className="text-pri-ink">
          Back to the order
        </Link>
      </div>
    )
  }
  return <OrderForm propertyId={order.data.propertyId} order={order.data} />
}
