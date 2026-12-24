// Receive at the gate (Stage 5 brick 10, design #44): phone first, with the receiver's PIN.
import { createFileRoute } from '@tanstack/react-router'
import { ReceivePage } from '@/components/purchase-orders/receive-page'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/stores/orders/$orderId/receive')({
  beforeLoad: ({ params }) => knownIds(params.orderId),
  staticData: { title: 'Receive' },
  component: ReceiveRoute,
})

function ReceiveRoute() {
  const { orderId } = Route.useParams()
  return <ReceivePage orderId={orderId} />
}
