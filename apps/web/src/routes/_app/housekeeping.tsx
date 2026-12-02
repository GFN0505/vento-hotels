// The room status board (spec: docs/specs/stage-2-room-status-board.md): behind the housekeeping
// module (decision 0021). The chip chosen stays in the URL (?show=rush), and so does the attendant
// picked in the panel (?attendant=…).
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import {
  type BoardFilter,
  isAttendantParam,
  isFilter,
} from '@/components/housekeeping/board-filters'
import { BoardPage } from '@/components/housekeeping/board-page'

type Search = { show?: BoardFilter; attendant?: string }

export const Route = createFileRoute('/_app/housekeeping')({
  staticData: { title: 'Housekeeping' },
  validateSearch: (search: Record<string, unknown>): Search => ({
    ...(isFilter(search.show) && search.show !== 'all' ? { show: search.show } : {}),
    ...(isAttendantParam(search.attendant) ? { attendant: search.attendant } : {}),
  }),
  component: HousekeepingRoute,
})

function HousekeepingRoute() {
  const { show, attendant } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="housekeeping">
      <BoardPage
        filter={show ?? 'all'}
        onFilter={(next) =>
          void navigate({
            search: ({ show: _, ...rest }) => (next === 'all' ? rest : { ...rest, show: next }),
            replace: true,
            resetScroll: false,
          })
        }
        attendant={attendant}
        onAttendant={(next) =>
          void navigate({
            search: ({ attendant: _, ...rest }) => (next ? { ...rest, attendant: next } : rest),
            replace: true,
            resetScroll: false,
          })
        }
      />
    </FeatureGate>
  )
}
