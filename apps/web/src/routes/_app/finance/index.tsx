// Finance › Ledger (Stage 5 brick 1; design #15 Journals): journals, chart of accounts, mapping and
// months for one company. Brick 6 adds Bills, Suppliers and Petty cash beside it. The company, tab, open journal and sheet live in the URL.
import { createFileRoute, Navigate, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { LedgerPage } from '@/components/ledger/ledger-page'
import { type OnLedgerSearch, readLedgerSearch } from '@/components/ledger/search'
import { useFinanceTabs } from '@/components/payables/finance-tabs'

export const Route = createFileRoute('/_app/finance/')({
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
  // Finance opens on the ledger; people who only enter bills or spend petty cash (a storekeeper, a
  // GM without the books) land on their first tab instead.
  const tabs = useFinanceTabs()
  const first = tabs[0]
  if (first && first.to !== '/finance') return <Navigate to={first.to} replace />
  return <LedgerPage search={search} onSearch={onSearch} />
}
