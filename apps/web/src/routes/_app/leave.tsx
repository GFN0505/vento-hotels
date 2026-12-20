// Leave (spec: docs/specs/stage-5-leave.md): the leave of the staff at the hotel the switch picks,
// behind Rosters & attendance (decision 0021). The filter and the page live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { LeavePage, type LeaveSearch } from '@/components/rosters/leave-page'

const SHOW = ['pending', 'approved', 'declined', 'cancelled'] as const

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): LeaveSearch {
  const out: LeaveSearch = {}
  const show = SHOW.find((s) => s === search.show)
  if (show) out.show = show
  const page = Number(search.page)
  if (Number.isInteger(page) && page > 1) out.page = page
  return out
}

export const Route = createFileRoute('/_app/leave')({
  staticData: { title: 'Leave' },
  validateSearch: readSearch,
  component: LeaveRoute,
})

function LeaveRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="rosters_attendance">
      <LeavePage search={search} onSearch={(next) => void navigate({ search: next })} />
    </FeatureGate>
  )
}
