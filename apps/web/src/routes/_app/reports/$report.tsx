// One report in the viewer (spec: docs/specs/stage-1-reports.md, design #35). The dates and the
// register's filter live in the URL; an unknown report is a not-found page.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { FeatureGate } from '@/components/feature-gate'
import type { OnReportSearch, ReportSearch } from '@/components/reports/report-page'
import { ReportRoute } from '@/components/reports/report-route'

const DATE = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// A tax return's key: "vat:NRS", "consumption_tax:LA" (Stage 5 brick 8).
const TAX_KEY = /^(vat|consumption_tax|wht):(NRS|[A-Z]{2})$/
const dateOf = (value: unknown) =>
  typeof value === 'string' && DATE.test(value) ? value : undefined

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): ReportSearch {
  return {
    date: dateOf(search.date),
    from: dateOf(search.from),
    to: dateOf(search.to),
    foreign: search.foreign === true || search.foreign === 'true' ? true : undefined,
    all: search.all === true || search.all === 'true' ? true : undefined,
    account:
      typeof search.account === 'string' && UUID.test(search.account) ? search.account : undefined,
    tax: typeof search.tax === 'string' && TAX_KEY.test(search.tax) ? search.tax : undefined,
  }
}

export const Route = createFileRoute('/_app/reports/$report')({
  staticData: { title: 'Report' },
  validateSearch: readSearch,
  component: ReportScreen,
})

function ReportScreen() {
  const { report } = Route.useParams()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnReportSearch = useCallback(
    (patch) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: true,
        resetScroll: false,
        // Same page: keep the menu it was opened from (lib/via.ts).
        state: true,
      }),
    [navigate],
  )
  return (
    <FeatureGate feature="front_desk">
      <ReportRoute report={report} search={search} onSearch={onSearch} />
    </FeatureGate>
  )
}
