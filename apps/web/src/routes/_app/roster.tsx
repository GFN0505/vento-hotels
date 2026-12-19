// Roster (spec: docs/specs/stage-5-rosters.md, design #16): a department's week of shifts at the
// hotel the switch picks, behind Rosters & attendance (decision 0021). The week and department live
// in the URL, so a link opens the same roster.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { RosterPage, type RosterSearch } from '@/components/rosters/roster-page'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): RosterSearch {
  const out: RosterSearch = {}
  if (typeof search.week === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(search.week)) {
    out.week = search.week
  }
  if (typeof search.department === 'string') out.department = search.department
  return out
}

export const Route = createFileRoute('/_app/roster')({
  staticData: { title: 'Roster' },
  validateSearch: readSearch,
  component: RosterRoute,
})

function RosterRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="rosters_attendance">
      <RosterPage search={search} onSearch={(next) => void navigate({ search: next })} />
    </FeatureGate>
  )
}
