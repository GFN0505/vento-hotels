// Attendance (spec: docs/specs/stage-5-rosters.md, design #44): a day's clock-ins against the
// published roster at the hotel the switch picks, behind Rosters & attendance (decision 0021). The
// day, the filter and the page live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { AttendancePage, type AttendanceSearch } from '@/components/rosters/attendance-page'

const SHOW = ['late', 'absent', 'on_duty', 'not_rostered', 'on_leave'] as const

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): AttendanceSearch {
  const out: AttendanceSearch = {}
  if (typeof search.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(search.date)) {
    out.date = search.date
  }
  const show = SHOW.find((s) => s === search.show)
  if (show) out.show = show
  const page = Number(search.page)
  if (Number.isInteger(page) && page > 1) out.page = page
  return out
}

export const Route = createFileRoute('/_app/attendance')({
  staticData: { title: 'Attendance' },
  validateSearch: readSearch,
  component: AttendanceRoute,
})

function AttendanceRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="rosters_attendance">
      <AttendancePage search={search} onSearch={(next) => void navigate({ search: next })} />
    </FeatureGate>
  )
}
