// Receive a transfer (Stage 5 brick 11): the receiving storekeeper's phone screen.
import { createFileRoute } from '@tanstack/react-router'
import { ReceiveTransferPage } from '@/components/requisitions/receive-transfer-page'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/stores/transfers/$transferId/receive')({
  beforeLoad: ({ params }) => knownIds(params.transferId),
  staticData: { title: 'Receive' },
  component: ReceiveTransferRoute,
})

function ReceiveTransferRoute() {
  const { transferId } = Route.useParams()
  return <ReceiveTransferPage transferId={transferId} />
}
