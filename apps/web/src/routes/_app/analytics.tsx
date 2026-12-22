// Analytics (spec: docs/specs/stage-6-analytics.md): the group's KPIs for the hotel the switch picks,
// or All hotels. The period, the comparison and the chart's figure live in the URL, so a reload or
// Back keeps them and a link opens the same view.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { AnalyticsPage, type AnalyticsSearch } from '@/components/analytics/analytics-page'
import { FeatureGate } from '@/components/feature-gate'

// Written out (not @vento/shared's lists) so the route options stay small on the first page.
const PERIODS = ['this_month', 'last_month', 'last_30_days', 'year_to_date'] as const
const COMPARES = ['previous_period', 'last_year'] as const

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
// Defaults (This month, Previous period, Occupancy) stay out of the URL.
function readSearch(search: Record<string, unknown>): AnalyticsSearch {
  const out: AnalyticsSearch = {}
  const period = PERIODS.find((p) => p === search.period)
  if (period && period !== 'this_month') out.period = period
  const compare = COMPARES.find((c) => c === search.compare)
  if (compare && compare !== 'previous_period') out.compare = compare
  if (search.chart === 'revpar') out.chart = 'revpar'
  return out
}

export const Route = createFileRoute('/_app/analytics')({
  staticData: { title: 'Analytics' },
  validateSearch: readSearch,
  component: AnalyticsRoute,
})

function AnalyticsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="analytics">
      <AnalyticsPage
        search={search}
        onSearch={(next) => void navigate({ search: next, replace: true, resetScroll: false })}
      />
    </FeatureGate>
  )
}
