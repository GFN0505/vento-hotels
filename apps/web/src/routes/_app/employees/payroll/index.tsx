// Payroll (Stage 5 brick 13): a company's runs by month, for the hotel switch. The page lives in
// the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { RunsPage } from '@/components/payroll/runs-page'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): { page?: number } {
  const page = Number(search.page)
  return Number.isInteger(page) && page > 1 ? { page } : {}
}

export const Route = createFileRoute('/_app/employees/payroll/')({
  staticData: { title: 'Payroll' },
  validateSearch: readSearch,
  component: PayrollRoute,
})

function PayrollRoute() {
  const { page } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return <RunsPage page={page} onPage={(next) => void navigate({ search: { page: next } })} />
}
