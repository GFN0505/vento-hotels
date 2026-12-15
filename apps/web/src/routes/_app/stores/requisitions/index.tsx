// Stores › Requisitions (Stage 5 brick 11): the chosen hotel's requisitions. Status and page live in
// the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { RequisitionsPage } from '@/components/requisitions/requisitions-page'
import { type RequisitionsSearch, readRequisitionsSearch } from '@/components/requisitions/search'

export const Route = createFileRoute('/_app/stores/requisitions/')({
  staticData: { title: 'Requisitions' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readRequisitionsSearch,
  component: RequisitionsRoute,
})

function RequisitionsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch = useCallback(
    (patch: RequisitionsSearch, push?: boolean) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <RequisitionsPage search={search} onSearch={onSearch} />
}
