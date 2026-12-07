// Maintenance: the work orders board and Assets & power (the power and diesel log) as tabs, behind
// the housekeeping module (decision 0021), like the rest of Stage 2's back of house.
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { MaintenanceTabs } from '@/components/maintenance/maintenance-tabs'

export const Route = createFileRoute('/_app/maintenance')({
  component: () => (
    <FeatureGate feature="housekeeping">
      <MaintenanceTabs />
      <Outlet />
    </FeatureGate>
  ),
})
