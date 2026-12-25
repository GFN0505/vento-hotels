// Guests › Messages › Message log (spec flow 6). Filters, search and page live in the URL, so Back
// works and a filtered log can be shared. People who only set up messages land on Templates.
import { createFileRoute, Navigate, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { LogPage } from '@/components/guest-messages/log-page'
import { useMessageTabs } from '@/components/guest-messages/messages-hotel'
import type { LogSearch, OnLogSearch } from '@/components/guest-messages/search'
import { useMe } from '@/lib/me'

// Written out, not imported: route options load with the first page (bundle-budget.json).
const KINDS = [
  'confirmation',
  'pre_arrival',
  'review_request',
  'transfer_instructions',
  'transfer_released',
  'arrival_check',
  'room_released',
] as const
const CHANNELS = ['whatsapp', 'sms', 'email'] as const
const STATUSES = ['queued', 'sent', 'delivered', 'read', 'failed', 'skipped'] as const
const DATE = /^\d{4}-\d{2}-\d{2}$/

function readSearch(search: Record<string, unknown>): LogSearch {
  const page = Number(search.page)
  const date = (value: unknown) =>
    typeof value === 'string' && DATE.test(value) ? value : undefined
  return {
    kind: KINDS.find((k) => k === search.kind),
    channel: CHANNELS.find((c) => c === search.channel),
    status: STATUSES.find((s) => s === search.status),
    from: date(search.from),
    to: date(search.to),
    q: typeof search.q === 'string' && search.q.trim() ? search.q.slice(0, 60) : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
  }
}

export const Route = createFileRoute('/_app/guests/messages/')({
  staticData: { title: 'Message log' },
  validateSearch: readSearch,
  component: LogRoute,
})

function LogRoute() {
  const me = useMe()
  const tabs = useMessageTabs()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnLogSearch = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  if (!me.isPending && tabs.length === 1 && tabs[0]?.to === '/guests/messages/templates') {
    return <Navigate to="/guests/messages/templates" replace />
  }
  return <LogPage search={search} onSearch={onSearch} />
}
