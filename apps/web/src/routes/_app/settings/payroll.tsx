// Settings › Payroll (spec: docs/specs/stage-5-employees.md): pay components and the statutory pay
// rules, behind the HR & payroll module (decision 0021).
import { createFileRoute } from '@tanstack/react-router'
import { PayrollPage } from '@/components/employees/payroll-page'
import { FeatureGate } from '@/components/feature-gate'

export const Route = createFileRoute('/_app/settings/payroll')({
  staticData: { title: 'Payroll' },
  component: () => (
    <FeatureGate feature="hr_payroll">
      <PayrollPage />
    </FeatureGate>
  ),
})
