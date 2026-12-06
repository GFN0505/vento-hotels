// The maintenance board (spec: docs/specs/stage-2-work-orders.md): work orders behind the
// housekeeping module (decision 0021). The area chip chosen stays in the URL (?area=kitchen).
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { type AreaFilter, isAreaFilter } from '@/components/maintenance/board-filters'
import { MaintenanceBoardPage } from '@/components/maintenance/board-page'

type Search = { area?: AreaFilter }

export const Route = createFileRoute('/_app/maintenance')({
  staticData: { title: 'Work orders' },
  validateSearch: (search: Record<string, unknown>): Search =>
    isAreaFilter(search.area) && search.area !== 'all' ? { area: search.area } : {},
  component: MaintenanceRoute,
})

function MaintenanceRoute() {
  const { area } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="housekeeping">
      <MaintenanceBoardPage
        area={area ?? 'all'}
        onArea={(next) =>
          void navigate({
            search: ({ area: _, ...rest }) => (next === 'all' ? rest : { ...rest, area: next }),
            replace: true,
            resetScroll: false,
          })
        }
      />
    </FeatureGate>
  )
}
