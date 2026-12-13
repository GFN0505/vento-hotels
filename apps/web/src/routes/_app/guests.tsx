// Guests & sales (Stage 4): guest profiles (brick 9) and Messages (brick 3). The
// whole section needs the guests & sales module (decision 0021).
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'

export const Route = createFileRoute('/_app/guests')({
  component: () => (
    <FeatureGate feature="guests_sales">
      <Outlet />
    </FeatureGate>
  ),
})
