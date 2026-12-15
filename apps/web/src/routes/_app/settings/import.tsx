// Settings › Data import (spec: docs/specs/stage-1-data-import.md, design #23).
import { createFileRoute } from '@tanstack/react-router'
import { DataImportPage } from '@/components/data-import/data-import-page'
import { FeatureGate } from '@/components/feature-gate'
import { useMe } from '@/lib/me'

export const Route = createFileRoute('/_app/settings/import')({
  staticData: { title: 'Data import' },
  component: ImportRoute,
})

// Ships behind the front desk module (decision 0021), or HR & payroll for HR's employees.
function ImportRoute() {
  const me = useMe()
  return (
    <FeatureGate feature={me.has('hr_payroll') ? 'hr_payroll' : 'front_desk'}>
      <DataImportPage />
    </FeatureGate>
  )
}
