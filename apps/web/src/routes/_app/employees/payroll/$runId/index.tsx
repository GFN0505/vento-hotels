// A payroll run (Stage 5 brick 13): review, approve, pay, files and payslips.
import { createFileRoute } from '@tanstack/react-router'
import { RunPage } from '@/components/payroll/run-page'

export const Route = createFileRoute('/_app/employees/payroll/$runId/')({
  staticData: { title: 'Payroll run' },
  component: RunRoute,
})

function RunRoute() {
  const { runId } = Route.useParams()
  return <RunPage runId={runId} />
}
