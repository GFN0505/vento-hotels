// Settings › Data import (spec: docs/specs/stage-1-data-import.md, design #23).
import { createFileRoute } from '@tanstack/react-router'
import { DataImportPage } from '@/components/data-import/data-import-page'
import { FeatureGate } from '@/components/feature-gate'

export const Route = createFileRoute('/_app/settings/import')({
  staticData: { title: 'Data import' },
  // Ships behind the front desk module (decision 0021).
  component: () => (
    <FeatureGate feature="front_desk">
      <DataImportPage />
    </FeatureGate>
  ),
})
