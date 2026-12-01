// The Front desk lists (spec: docs/specs/stage-1-front-desk-check-in.md): behind the front desk
// module (decision 0021). `?tab=` opens a tab (Home's figures link to Departures and In house).

import { createFileRoute } from '@tanstack/react-router'
import type { FrontDeskTab } from '@vento/shared'
import { FeatureGate } from '@/components/feature-gate'
import { FrontDeskPage } from '@/components/front-desk/front-desk-page'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): { tab?: FrontDeskTab | undefined } {
  const tab = search.tab
  return {
    tab: tab === 'arrivals' || tab === 'departures' || tab === 'in_house' ? tab : undefined,
  }
}

export const Route = createFileRoute('/_app/front-desk')({
  staticData: { title: 'Front desk' },
  validateSearch: readSearch,
  component: FrontDeskRoute,
})

function FrontDeskRoute() {
  const { tab } = Route.useSearch()
  return (
    <FeatureGate feature="front_desk">
      <FrontDeskPage tab={tab} />
    </FeatureGate>
  )
}
