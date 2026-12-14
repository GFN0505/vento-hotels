// Finance › Suppliers (Stage 5 brick 6): the group's suppliers. Segment, search, page and the open
// sheet live in the URL, so a supplier can be linked and the back button works.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import {
  type OnSearch,
  readSuppliersSearch,
  type SuppliersSearch,
} from '@/components/payables/search'
import { SuppliersPage } from '@/components/payables/suppliers-page'

export const Route = createFileRoute('/_app/finance/suppliers')({
  staticData: { title: 'Suppliers' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readSuppliersSearch,
  component: SuppliersRoute,
})

function SuppliersRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnSearch<SuppliersSearch> = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <SuppliersPage search={search} onSearch={onSearch} />
}
