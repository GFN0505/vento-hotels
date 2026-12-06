// Inspections (spec: docs/specs/stage-2-inspections.md): a supervisor or GM passes or sends back the
// rooms attendants finished, behind the housekeeping module (decision 0021). The room open stays in
// the URL (?room=), so Back on the phone returns to the list and the board can link to one room.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { InspectionsPage } from '@/components/housekeeping/inspections-page'

type Search = { room?: string }

export const Route = createFileRoute('/_app/inspections')({
  staticData: { title: 'Inspections' },
  validateSearch: (search: Record<string, unknown>): Search =>
    typeof search.room === 'string' && /^[0-9a-f-]{36}$/i.test(search.room)
      ? { room: search.room }
      : {},
  component: InspectionsRoute,
})

function InspectionsRoute() {
  const { room } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="housekeeping">
      <InspectionsPage
        room={room}
        onRoom={(next) =>
          void navigate({
            search: ({ room: _, ...rest }) => (next ? { ...rest, room: next } : rest),
          })
        }
      />
    </FeatureGate>
  )
}
