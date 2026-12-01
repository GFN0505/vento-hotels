// Reports (spec: docs/specs/stage-1-reports.md, design #35 RepCatalogue): the catalogue. Behind the
// front desk module (decision 0021).
import { createFileRoute } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { CataloguePage } from '@/components/reports/catalogue-page'

export const Route = createFileRoute('/_app/reports/')({
  staticData: { title: 'Reports' },
  component: () => (
    <FeatureGate feature="front_desk">
      <CataloguePage />
    </FeatureGate>
  ),
})
