// Guest inbox (specs: stage-4-whatsapp-inbox.md, stage-4-instagram-inbox.md): every WhatsApp and
// Instagram chat with the hotel, behind the booking_engine switch (decision 0021). The filter,
// channel, search, page and open chat live in the URL (?filter=unread&channel=instagram&q=4567&
// chat=…), so Back on a phone closes the chat.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { FeatureGate } from '@/components/feature-gate'
import { InboxPage } from '@/components/inbox/inbox-page'
import type { InboxSearch, OnInboxSearch } from '@/components/inbox/search'

// Written out, not imported: the route's search check sits in the first page's code, and a value
// from @vento/shared would pull the whole package into it.
const FILTERS = ['unread', 'mine', 'unassigned'] as const
const isFilter = (value: unknown): value is (typeof FILTERS)[number] =>
  FILTERS.includes(value as (typeof FILTERS)[number])

function readSearch(search: Record<string, unknown>): InboxSearch {
  const page = Number(search.page)
  return {
    ...(isFilter(search.filter) ? { filter: search.filter } : {}),
    ...(search.channel === 'whatsapp' || search.channel === 'instagram'
      ? { channel: search.channel }
      : {}),
    ...(typeof search.q === 'string' && search.q.trim() ? { q: search.q.slice(0, 60) } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
    ...(typeof search.chat === 'string' && /^[0-9a-f-]{36}$/i.test(search.chat)
      ? { chat: search.chat }
      : {}),
  }
}

export const Route = createFileRoute('/_app/inbox')({
  staticData: { title: 'Guest inbox' },
  validateSearch: readSearch,
  component: InboxRoute,
})

function InboxRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch: OnInboxSearch = useCallback(
    (patch, options) =>
      void navigate({
        search: (prev) => {
          const next = { ...prev, ...patch }
          return Object.fromEntries(
            Object.entries(next).filter(([, value]) => value !== undefined),
          ) as InboxSearch
        },
        replace: !options?.push,
        resetScroll: false,
      }),
    [navigate],
  )
  return (
    <FeatureGate feature="booking_engine">
      <InboxPage search={search} onSearch={onSearch} />
    </FeatureGate>
  )
}
