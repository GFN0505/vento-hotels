// One transfer (Stage 5 brick 11): its lines and actions.
import { createFileRoute } from '@tanstack/react-router'
import { TransferPage } from '@/components/requisitions/transfer-page'

export const Route = createFileRoute('/_app/stores/transfers/$transferId/')({
  staticData: { title: 'Transfer' },
  component: TransferRoute,
})

function TransferRoute() {
  const { transferId } = Route.useParams()
  return <TransferPage transferId={transferId} />
}
