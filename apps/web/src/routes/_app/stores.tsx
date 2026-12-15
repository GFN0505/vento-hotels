// Stores (Stage 5 brick 9): behind the inventory module (decision 0021).
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'

export const Route = createFileRoute('/_app/stores')({
  component: () => (
    <FeatureGate feature="inventory">
      <Outlet />
    </FeatureGate>
  ),
})
