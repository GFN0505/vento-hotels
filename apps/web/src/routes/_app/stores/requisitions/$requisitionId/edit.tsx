// Edit a draft requisition (Stage 5 brick 11): only its raiser, only while it is a draft.
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { RequisitionForm } from '@/components/requisitions/requisition-form'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/stores/requisitions/$requisitionId/edit')({
  beforeLoad: ({ params }) => knownIds(params.requisitionId),
  staticData: { title: 'Edit requisition' },
  component: EditRequisitionRoute,
})

function EditRequisitionRoute() {
  const { requisitionId } = Route.useParams()
  const requisition = useQuery(orpc.requisitions.get.queryOptions({ input: { requisitionId } }))
  useScopedTitle('Edit requisition')
  if (requisition.isPending) return <RowsSkeleton rows={6} label="Loading the requisition" />
  if (!requisition.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">{problemMessage(requisition.error)}</p>
        <LoadError onRetry={() => requisition.refetch()} retrying={requisition.isFetching} />
      </div>
    )
  }
  if (!requisition.data.can.edit) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">Only a draft can be changed, by whoever raised it.</p>
        <Link
          to="/stores/requisitions/$requisitionId"
          params={{ requisitionId }}
          className="text-pri-ink"
        >
          Back to the requisition
        </Link>
      </div>
    )
  }
  return <RequisitionForm propertyId={requisition.data.propertyId} requisition={requisition.data} />
}
