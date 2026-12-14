// Finance › Accounting (Stage 5 brick 1, moved here by the finance home brick; design #15
// Journals): journals, chart of accounts, mapping and months for one company. The company, tab,
// open journal and sheet live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { LedgerPage } from '@/components/ledger/ledger-page'
import { type OnLedgerSearch, readLedgerSearch } from '@/components/ledger/search'

export const Route = createFileRoute('/_app/finance/accounting')({
  staticData: { title: 'Ledger' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readLedgerSearch,
  component: LedgerRoute,
})

function LedgerRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnLedgerSearch = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <LedgerPage search={search} onSearch={onSearch} />
}
