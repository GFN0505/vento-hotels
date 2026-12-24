// One bank account's reconciliation (Stage 5 brick 7). The month lives in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { ReconciliationPage } from '@/components/bank/reconciliation-page'
import { knownIds } from '@/lib/known-id'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): { month?: string | undefined } {
  const month = search.month
  return {
    month: typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : undefined,
  }
}

export const Route = createFileRoute('/_app/finance/bank/$accountId')({
  beforeLoad: ({ params }) => knownIds(params.accountId),
  staticData: { title: 'Bank' },
  validateSearch: readSearch,
  component: ReconciliationRoute,
})

function ReconciliationRoute() {
  const { accountId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <ReconciliationPage
      accountId={accountId}
      month={search.month}
      onMonth={(month) => void navigate({ search: { month }, replace: true, resetScroll: false })}
    />
  )
}
