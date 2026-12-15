// Employees (Stage 5 brick 12): everyone on the payroll for the hotel switch. Filters, search and
// page live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { EmployeesPage } from '@/components/employees/employees-page'
import { type EmployeesSearch, readEmployeesSearch } from '@/components/employees/search'

export const Route = createFileRoute('/_app/employees/')({
  staticData: { title: 'Employees' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readEmployeesSearch,
  component: EmployeesRoute,
})

function EmployeesRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch = useCallback(
    (patch: EmployeesSearch, push?: boolean) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <EmployeesPage search={search} onSearch={onSearch} />
}
