// Rates & channels › Booking assistant (Stage 4 brick 8). Behind the booking engine module
// (decision 0021).
import { createFileRoute } from '@tanstack/react-router'
import { AssistantPage } from '@/components/assistant/settings-page'
import { FeatureGate } from '@/components/feature-gate'

export const Route = createFileRoute('/_app/rates/assistant')({
  // The tab title as soon as navigation starts (components/shell/route-title.ts).
  staticData: { title: 'Booking assistant' },
  component: () => (
    <FeatureGate feature="booking_engine">
      <AssistantPage />
    </FeatureGate>
  ),
})
