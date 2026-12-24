// A payroll run (Stage 5 brick 13): review, approve, pay, files and payslips.
import { createFileRoute } from '@tanstack/react-router'
import { RunPage } from '@/components/payroll/run-page'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/employees/payroll/$runId/')({
  beforeLoad: ({ params }) => knownIds(params.runId),
  staticData: { title: 'Payroll run' },
  component: RunRoute,
})

function RunRoute() {
  const { runId } = Route.useParams()
  return <RunPage runId={runId} />
}
