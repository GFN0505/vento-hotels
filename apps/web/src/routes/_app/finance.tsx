// Finance (Stage 5): behind the finance module (decision 0021). Brick 1 brings the ledger.
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'

export const Route = createFileRoute('/_app/finance')({
  component: () => (
    <FeatureGate feature="finance">
      <Outlet />
    </FeatureGate>
  ),
})
