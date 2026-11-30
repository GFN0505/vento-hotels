// Night audit (spec: docs/specs/stage-1-night-audit.md): a hotel page behind the front desk module
// (decision 0021). The step and the Earlier closes page live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { FeatureGate } from '@/components/feature-gate'
import {
  type AuditSearch,
  NightAuditPage,
  type OnAuditSearch,
} from '@/components/night-audit/night-audit-page'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): AuditSearch {
  const page = Number(search.page)
  return {
    step: search.step === 'no-shows' || search.step === 'post' ? search.step : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
  }
}

export const Route = createFileRoute('/_app/night-audit')({
  staticData: { title: 'Night audit' },
  validateSearch: readSearch,
  component: NightAuditRoute,
})

function NightAuditRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnAuditSearch = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return (
    <FeatureGate feature="front_desk">
      <NightAuditPage search={search} onSearch={onSearch} />
    </FeatureGate>
  )
}
