// Rates & channels › Channels (Stage 4 brick 4). Behind the booking engine module (decision 0021).
// The tab and the sync log's and Incoming's filters and page live in the URL, so Open sync log and
// Open Incoming can link here.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { ChannelsPage } from '@/components/channels/channels-page'
import type { ChannelsSearch, OnChannelsSearch } from '@/components/channels/search'
import { FeatureGate } from '@/components/feature-gate'

// Written out, not imported: route options load with the first page (bundle-budget.json).
const STATUSES = ['queued', 'sending', 'sent', 'retrying', 'failed', 'covered'] as const
const RESULTS = [
  'pending',
  'waiting',
  'taken',
  'overbooked',
  'ignored_older',
  'ignored_unknown',
  'needs_look',
] as const
const DATE = /^\d{4}-\d{2}-\d{2}$/

function readSearch(search: Record<string, unknown>): ChannelsSearch {
  const page = Number(search.page)
  const date = (value: unknown) =>
    typeof value === 'string' && DATE.test(value) ? value : undefined
  return {
    tab: search.tab === 'log' || search.tab === 'incoming' ? search.tab : undefined,
    status: STATUSES.find((s) => s === search.status),
    result: RESULTS.find((r) => r === search.result),
    from: date(search.from),
    to: date(search.to),
    page: Number.isInteger(page) && page > 1 ? page : undefined,
  }
}

export const Route = createFileRoute('/_app/rates/channels')({
  staticData: { title: 'Channels' },
  validateSearch: readSearch,
  component: ChannelsRoute,
})

function ChannelsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnChannelsSearch = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => ({ ...prev, ...patch }),
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return (
    <FeatureGate feature="booking_engine">
      <ChannelsPage search={search} onSearch={onSearch} />
    </FeatureGate>
  )
}
