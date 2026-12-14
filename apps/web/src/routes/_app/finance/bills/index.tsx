// Finance › Bills (Stage 5 brick 6): what the hotels owe suppliers. View, overdue filter, search,
// page and the New bill sheet live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { BillsPage } from '@/components/payables/bills-page'
import { type BillsSearch, type OnSearch, readBillsSearch } from '@/components/payables/search'

export const Route = createFileRoute('/_app/finance/bills/')({
  staticData: { title: 'Bills' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readBillsSearch,
  component: BillsRoute,
})

function BillsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnSearch<BillsSearch> = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <BillsPage search={search} onSearch={onSearch} />
}
