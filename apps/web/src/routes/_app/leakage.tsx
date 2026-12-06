// Leakage: the owner's daily report on screen (design #20; spec:
// docs/specs/stage-1-owner-report.md). A hotel page behind the front desk module; the business
// date lives in the URL, so the emailed link opens the same day.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { LeakagePage } from '@/components/leakage/leakage-page'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
// `exception` opens that exception's notes panel (the GM's "asked about" alert links here).
function readSearch(search: Record<string, unknown>): {
  date?: string | undefined
  exception?: string | undefined
} {
  const date = search.date
  const exception = search.exception
  return {
    date: typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
    exception:
      typeof exception === 'string' && /^[0-9a-f-]{36}$/.test(exception) ? exception : undefined,
  }
}

export const Route = createFileRoute('/_app/leakage')({
  staticData: { title: 'Leakage' },
  validateSearch: readSearch,
  component: LeakageRoute,
})

function LeakageRoute() {
  const { date } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="front_desk">
      <LeakagePage
        date={date}
        onDate={(next) =>
          void navigate({ search: { date: next }, replace: true, resetScroll: false })
        }
      />
    </FeatureGate>
  )
}
