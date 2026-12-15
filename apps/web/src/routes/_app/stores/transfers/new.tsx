// New transfer (Stage 5 brick 11): from one of the chosen hotel's stores.
import { createFileRoute } from '@tanstack/react-router'
import { TransferForm } from '@/components/requisitions/transfer-form'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'

export const Route = createFileRoute('/_app/stores/transfers/new')({
  staticData: { title: 'New transfer' },
  component: NewTransferRoute,
})

function NewTransferRoute() {
  useScopedTitle('New transfer')
  const { scope } = useProperty()
  if (scope?.kind !== 'hotel') {
    return <PickHotel title="Transfers go from one hotel's stores. Pick a hotel." />
  }
  return <TransferForm key={scope.hotel.id} propertyId={scope.hotel.id} />
}
