// Restaurant & bar (Stage 3): Menu and Outlets and tables as tabs (brick 1); orders, tickets and
// bills join in the bricks after it. Behind the restaurant_pos module (decision 0021).
import { createFileRoute, Outlet } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { RestaurantTabs } from '@/components/pos/restaurant-tabs'

export const Route = createFileRoute('/_app/restaurant')({
  component: () => (
    <FeatureGate feature="restaurant_pos">
      <RestaurantTabs />
      <Outlet />
    </FeatureGate>
  ),
})
