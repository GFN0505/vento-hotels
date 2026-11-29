// Corporate accounts (design #10; spec: docs/specs/stage-1-city-ledger.md): the section ships behind
// the front desk module (decision 0021) until Guests & sales arrives in Stage 4.
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'

export const Route = createFileRoute('/_app/corporate')({
  component: () => (
    <FeatureGate feature="front_desk">
      <Outlet />
    </FeatureGate>
  ),
})
