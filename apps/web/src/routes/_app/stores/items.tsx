// Stores › Items (Stage 5 brick 9): the group's items. Search and page live in the URL.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { ItemsPage, type ItemsSearch } from '@/components/stores/items-page'

export const Route = createFileRoute('/_app/stores/items')({
  staticData: { title: 'Items' },
  // Hand-written rather than zod: route options load with the first page (bundle-budget.json).
  validateSearch: (search: Record<string, unknown>): ItemsSearch => {
    const page = Number(search.page)
    return {
      ...(typeof search.q === 'string' && search.q.trim()
        ? { q: search.q.trim().slice(0, 80) }
        : {}),
      ...(Number.isInteger(page) && page > 1 ? { page } : {}),
    }
  },
  component: ItemsRoute,
})

function ItemsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch = useCallback(
    (patch: ItemsSearch) =>
      void navigate({
        search: (prev) => {
          const next = { ...prev, ...patch }
          return {
            ...(next.q ? { q: next.q } : {}),
            ...(next.page && next.page > 1 ? { page: next.page } : {}),
          }
        },
        replace: true,
        resetScroll: false,
      }),
    [navigate],
  )
  return <ItemsPage search={search} onSearch={onSearch} />
}
