// A payslip (Stage 5 brick 13): one employee's line on a run, with Download PDF.
import { createFileRoute } from '@tanstack/react-router'
import { PayslipPage } from '@/components/payroll/payslip-page'
import { knownIds } from '@/lib/known-id'

export const Route = createFileRoute('/_app/employees/payroll/$runId/payslips/$lineId')({
  beforeLoad: ({ params }) => knownIds(params.runId, params.lineId),
  staticData: { title: 'Payslip' },
  component: PayslipRoute,
})

function PayslipRoute() {
  const { runId, lineId } = Route.useParams()
  return <PayslipPage runId={runId} lineId={lineId} />
}
