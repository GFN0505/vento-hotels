// Receive at the gate (Stage 5 brick 10, design #44): phone first, with the receiver's PIN.
import { createFileRoute } from '@tanstack/react-router'
import { ReceivePage } from '@/components/purchase-orders/receive-page'

export const Route = createFileRoute('/_app/stores/orders/$orderId/receive')({
  staticData: { title: 'Receive' },
  component: ReceiveRoute,
})

function ReceiveRoute() {
  const { orderId } = Route.useParams()
  return <ReceivePage orderId={orderId} />
}
