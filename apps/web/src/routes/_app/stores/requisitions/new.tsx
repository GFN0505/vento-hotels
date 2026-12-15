// New requisition (Stage 5 brick 11): a head of department asks one of the hotel's stores.
import { createFileRoute } from '@tanstack/react-router'
import { RequisitionForm } from '@/components/requisitions/requisition-form'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'

export const Route = createFileRoute('/_app/stores/requisitions/new')({
  staticData: { title: 'New requisition' },
  component: NewRequisitionRoute,
})

function NewRequisitionRoute() {
  useScopedTitle('New requisition')
  const { scope } = useProperty()
  if (scope?.kind !== 'hotel') {
    return <PickHotel title="Each hotel's departments ask its own stores. Pick a hotel." />
  }
  // Keyed by hotel: switching hotels starts afresh with that hotel's stores.
  return <RequisitionForm key={scope.hotel.id} propertyId={scope.hotel.id} />
}
