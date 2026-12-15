// Employees (Stage 5 brick 12): behind the HR & payroll module (decision 0021).
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'

export const Route = createFileRoute('/_app/employees')({
  component: () => (
    <FeatureGate feature="hr_payroll">
      <Outlet />
    </FeatureGate>
  ),
})
