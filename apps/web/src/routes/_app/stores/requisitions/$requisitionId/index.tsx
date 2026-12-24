// One requisition (Stage 5 brick 11): its lines, issues and actions. The open dialog (Approve,
// Decline, Cancel) lives in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { RequisitionPage } from '@/components/requisitions/requisition-page'
import { type RequisitionSearch, readRequisitionSearch } from '@/components/requisitions/search'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/stores/requisitions/$requisitionId/')({
  beforeLoad: ({ params }) => knownIds(params.requisitionId),
  staticData: { title: 'Requisition' },
  validateSearch: readRequisitionSearch,
  component: RequisitionRoute,
})

function RequisitionRoute() {
  const { requisitionId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch = useCallback(
    (patch: RequisitionSearch, push?: boolean) =>
      void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: !push }),
    [navigate],
  )
  return <RequisitionPage requisitionId={requisitionId} search={search} onSearch={onSearch} />
}
