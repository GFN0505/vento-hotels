// One bill (Stage 5 brick 6): its lines, approval, payments and actions. The open sheet (Edit or
// Record payment) lives in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { BillPage } from '@/components/payables/bill-page'
import { type BillSearch, type OnSearch, readBillSearch } from '@/components/payables/search'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/finance/bills/$billId')({
  beforeLoad: ({ params }) => knownIds(params.billId),
  staticData: { title: 'Bill' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readBillSearch,
  component: BillRoute,
})

function BillRoute() {
  const { billId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnSearch<BillSearch> = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <BillPage billId={billId} search={search} onSearch={onSearch} />
}
