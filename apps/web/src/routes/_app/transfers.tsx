// Transfers to confirm (decision 0053): bookings awaiting a bank transfer at one hotel, behind the
// front desk module. The page lives in the URL; notifications for "guest says paid" open it.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { TransfersPage, type TransfersSearch } from '@/components/transfers/transfers-page'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): TransfersSearch {
  const page = Number(search.page)
  return { page: Number.isInteger(page) && page > 1 ? page : undefined }
}

export const Route = createFileRoute('/_app/transfers')({
  staticData: { title: 'Transfers to confirm' },
  validateSearch: readSearch,
  component: TransfersRoute,
})

function TransfersRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="front_desk">
      <TransfersPage
        search={search}
        onSearch={(patch) =>
          void navigate({ search: (prev) => ({ ...prev, ...patch }), resetScroll: false })
        }
      />
    </FeatureGate>
  )
}
