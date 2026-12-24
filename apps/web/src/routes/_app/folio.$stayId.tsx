// A stay's folio (design #7, spec "Folios"): a hotel page behind the front desk module. The folio
// letter and Show voids live in the URL; the page's code loads only when it is opened.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { FolioPage, type FolioSearch } from '@/components/folio/folio-page'
import { knownIds } from '@/lib/known-id'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): FolioSearch {
  return {
    letter: search.letter === 'B' || search.letter === 'M' ? search.letter : undefined,
    voids: search.voids === true || search.voids === 'true' ? true : undefined,
  }
}

export const Route = createFileRoute('/_app/folio/$stayId')({
  beforeLoad: ({ params }) => knownIds(params.stayId),
  staticData: { title: 'Folio' },
  validateSearch: readSearch,
  component: FolioRoute,
})

function FolioRoute() {
  const { stayId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="front_desk">
      <FolioPage
        stayId={stayId}
        search={search}
        onSearch={(patch) =>
          void navigate({
            search: (prev) => ({ ...prev, ...patch }),
            replace: true,
            resetScroll: false,
          })
        }
      />
    </FeatureGate>
  )
}
