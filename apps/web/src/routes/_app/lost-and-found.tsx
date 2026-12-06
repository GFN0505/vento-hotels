// Lost and found (spec: docs/specs/stage-2-lost-and-found.md): found items with their photo, room and
// storage place, behind the housekeeping module (decision 0021). The chip, the page and the item
// open stay in the URL (?view=due&page=2&item=), so Back on the phone closes the item.

import { createFileRoute, useNavigate } from '@tanstack/react-router'
import type { LostItemView } from '@vento/shared'
import { FeatureGate } from '@/components/feature-gate'
import { LostAndFoundPage } from '@/components/lost-and-found/lost-and-found-page'

type Search = { view?: LostItemView; page?: number; item?: string }

// Written out, not imported: the route's search check sits in the first page's code, and a value
// from @vento/shared would pull the whole package into it.
const isView = (value: unknown): value is LostItemView => value === 'due' || value === 'closed'

export const Route = createFileRoute('/_app/lost-and-found')({
  staticData: { title: 'Lost and found' },
  validateSearch: (search: Record<string, unknown>): Search => {
    const page = Number(search.page)
    return {
      ...(isView(search.view) ? { view: search.view } : {}),
      ...(Number.isInteger(page) && page > 1 ? { page } : {}),
      ...(typeof search.item === 'string' && /^[0-9a-f-]{36}$/i.test(search.item)
        ? { item: search.item }
        : {}),
    }
  },
  component: LostAndFoundRoute,
})

function LostAndFoundRoute() {
  const { view, page, item } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FeatureGate feature="housekeeping">
      <LostAndFoundPage
        view={view ?? 'held'}
        page={page ?? 1}
        item={item}
        onView={(next) =>
          void navigate({
            search: ({ view: _, page: __, ...rest }) =>
              next === 'held' ? rest : { ...rest, view: next },
            replace: true,
            resetScroll: false,
          })
        }
        onPage={(next) =>
          void navigate({
            search: ({ page: _, ...rest }) => (next > 1 ? { ...rest, page: next } : rest),
          })
        }
        onItem={(next) =>
          void navigate({
            search: ({ item: _, ...rest }) => (next ? { ...rest, item: next } : rest),
          })
        }
      />
    </FeatureGate>
  )
}
