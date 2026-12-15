// Add employee (Stage 5 brick 12): one page; the hotel switch's hotel is ticked to start with.
import { createFileRoute } from '@tanstack/react-router'
import { EmployeeForm } from '@/components/employees/employee-form'
import { useProperty } from '@/components/shell/property-context'

export const Route = createFileRoute('/_app/employees/new')({
  staticData: { title: 'Add employee' },
  component: NewEmployeeRoute,
})

function NewEmployeeRoute() {
  const { scope } = useProperty()
  const propertyId = scope?.kind === 'hotel' ? scope.hotel.id : undefined
  return <EmployeeForm key={propertyId ?? 'all'} propertyId={propertyId} />
}
