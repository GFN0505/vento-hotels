// Issue on a requisition (Stage 5 brick 11): the storekeeper's phone screen.
import { createFileRoute } from '@tanstack/react-router'
import { IssuePage } from '@/components/requisitions/issue-page'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/stores/requisitions/$requisitionId/issue')({
  beforeLoad: ({ params }) => knownIds(params.requisitionId),
  staticData: { title: 'Issue' },
  component: IssueRoute,
})

function IssueRoute() {
  const { requisitionId } = Route.useParams()
  return <IssuePage requisitionId={requisitionId} />
}
