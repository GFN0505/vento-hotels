// Settings › Housekeeping (spec: docs/specs/stage-2-assign-rooms.md): room credits per room type.
import { createFileRoute } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { HousekeepingSettingsPage } from '@/components/housekeeping/credits-page'

export const Route = createFileRoute('/_app/settings/housekeeping')({
  staticData: { title: 'Housekeeping' },
  // Ships behind the housekeeping module (decision 0021).
  component: () => (
    <FeatureGate feature="housekeeping">
      <HousekeepingSettingsPage />
    </FeatureGate>
  ),
})
