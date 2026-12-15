// An employee (Stage 5 brick 12): details, pay, bank and year to date. The open dialog lives in
// the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { EmployeePage } from '@/components/employees/employee-page'
import { readEmployeeSearch } from '@/components/employees/search'

export const Route = createFileRoute('/_app/employees/$employeeId')({
  staticData: { title: 'Employee' },
  validateSearch: readEmployeeSearch,
  component: EmployeeRoute,
})

function EmployeeRoute() {
  const { employeeId } = Route.useParams()
  const { dialog } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <EmployeePage
      employeeId={employeeId}
      dialog={dialog}
      onDialog={(next) =>
        void navigate({ search: next ? { dialog: next } : {}, replace: !next, resetScroll: false })
      }
    />
  )
}
