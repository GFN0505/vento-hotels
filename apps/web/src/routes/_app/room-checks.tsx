// Room checks (spec: docs/specs/stage-2-room-checks.md): the attendant's and supervisor's floor checks
// on the housekeeping phone, behind the housekeeping module (decision 0021). The floor open stays in
// the URL (?floor=4), so Back on the phone returns to the list.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { RoomChecksPage } from '@/components/room-checks/room-checks-page'

type Search = { floor?: number }

export const Route = createFileRoute('/_app/room-checks')({
  staticData: { title: 'Room checks' },
  validateSearch: (search: Record<string, unknown>): Search => {
    const floor = Number(search.floor)
    return Number.isInteger(floor) && search.floor !== undefined && search.floor !== ''
      ? { floor }
      : {}
  },
  component: RoomChecksRoute,
})

function RoomChecksRoute() {
  const { floor } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="housekeeping">
      <RoomChecksPage
        floor={floor}
        onFloor={(next) =>
          void navigate({
            search: ({ floor: _, ...rest }) =>
              next === undefined ? rest : { ...rest, floor: next },
          })
        }
      />
    </FeatureGate>
  )
}
