// Finance › Petty cash (Stage 5 brick 6): the chosen hotel's float. The page and the open dialog
// live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { PettyCashPage } from '@/components/payables/petty-cash-page'
import {
  type OnSearch,
  type PettyCashSearch,
  readPettyCashSearch,
} from '@/components/payables/search'

export const Route = createFileRoute('/_app/finance/petty-cash')({
  staticData: { title: 'Petty cash' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: readPettyCashSearch,
  component: PettyCashRoute,
})

function PettyCashRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnSearch<PettyCashSearch> = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return <PettyCashPage search={search} onSearch={onSearch} />
}
