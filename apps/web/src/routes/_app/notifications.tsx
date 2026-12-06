// Notifications (spec: stage-2-notifications.md): reached from the bell's See all, no sidebar item.
// The filter and page live in the URL. Platform-wide: no module switch, every role has alerts.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import {
  NotificationsPage,
  type NotificationsSearch,
  type OnNotificationsSearch,
} from '@/components/notifications/notifications-page'

// Hand-written rather than zod: route options load with the first page (bundle-budget.json).
function readSearch(search: Record<string, unknown>): NotificationsSearch {
  const page = Number(search.page)
  return {
    filter: search.filter === 'action' ? 'action' : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
  }
}

export const Route = createFileRoute('/_app/notifications')({
  staticData: { title: 'Notifications' },
  validateSearch: readSearch,
  component: NotificationsRoute,
})

function NotificationsRoute() {
  const search = Route.useSearch()
  const { user } = Route.useRouteContext()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnNotificationsSearch = useCallback(
    (patch) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: true,
        resetScroll: false,
      }),
    [navigate],
  )
  return <NotificationsPage search={search} onSearch={onSearch} userName={user.name} />
}
