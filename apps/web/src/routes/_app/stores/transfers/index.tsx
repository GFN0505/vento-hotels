// Stores › Transfers (Stage 5 brick 11): stock sent from and to the chosen hotel's stores. The
// filter and page live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { readTransfersSearch, type TransfersSearch } from '@/components/requisitions/search'
import { TransfersPage } from '@/components/requisitions/transfers-page'

export const Route = createFileRoute('/_app/stores/transfers/')({
  staticData: { title: 'Transfers' },
  validateSearch: readTransfersSearch,
  component: TransfersRoute,
})

function TransfersRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch = useCallback(
    (patch: TransfersSearch, push?: boolean) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <TransfersPage search={search} onSearch={onSearch} />
}
