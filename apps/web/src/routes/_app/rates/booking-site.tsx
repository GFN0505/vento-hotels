// Rates & channels › Booking site (Stage 4 brick 1). Behind the booking engine module (decision 0021).
import { createFileRoute } from '@tanstack/react-router'
import { BookingSitePage } from '@/components/booking-site/settings-page'
import { FeatureGate } from '@/components/feature-gate'

export const Route = createFileRoute('/_app/rates/booking-site')({
  // The tab title as soon as navigation starts (components/shell/route-title.ts).
  staticData: { title: 'Booking site' },
  component: () => (
    <FeatureGate feature="booking_engine">
      <BookingSitePage />
    </FeatureGate>
  ),
})
