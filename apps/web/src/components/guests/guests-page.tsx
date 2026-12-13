// Guests (spec: stage-4-guest-profiles, "List and search"; design #41): every profile of the group,
// one per person, the same whichever hotel is chosen. Search by name, phone or email (masked as
// everywhere); All, VIP, Blacklisted and Possible duplicates; the page in the URL. Needs a
// connection: profiles are group data, not kept on the device.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, Navigate } from '@tanstack/react-router'
import {
  DUPLICATE_REASON_LABELS,
  type DuplicatePair,
  GUEST_READERS,
  type GuestListRow,
} from '@vento/shared'
import { ChevronRight, CopyCheck, Search, SearchX, Users, WifiOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { CORPORATE_READ } from '@/components/corporate/permissions'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { Segmented } from '@/components/ui/segmented'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { contactLine, duplicatesLabel, fullName, lastStayLine, staysLabel } from './format'
import { GuestsTabs } from './guests-tabs'
import type { GuestsSearch, GuestView, OnGuestsSearch } from './search'

const PAGE_SIZE = 50

export function GuestsPage({
  search,
  onSearch,
}: {
  search: GuestsSearch
  onSearch: OnGuestsSearch
}) {
  useScopedTitle('Guests', { groupWide: true })
  const me = useMe()
  const online = useOnline()
  const canRead = GUEST_READERS.some((p) => me.can(p))
  const view: GuestView = search.view ?? 'all'
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.guests.list.queryOptions({
      input: {
        q: search.q,
        filter: view === 'duplicates' ? 'all' : view,
        page,
        pageSize: PAGE_SIZE,
      },
    }),
    enabled: canRead && view !== 'duplicates',
    placeholderData: keepPreviousData,
  })
  const duplicates = useQuery({
    ...orpc.guests.duplicates.queryOptions({ input: {} }),
    enabled: canRead,
    staleTime: 60_000,
  })

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading guests" />
  if (!canRead) {
    // Message templates without guest profiles (e.g. a marketing role): the section's other page.
    if (me.can('guest_messages.setup')) return <Navigate to="/guests/messages/templates" replace />
    // Sales without guest profiles: the section's travel agents (brick 10).
    if (CORPORATE_READ.some((p) => me.can(p))) return <Navigate to="/guests/agents" replace />
    return <NoAccess what="guest profiles" ask="Ask your GM if you need them." />
  }
  const pairs = duplicates.data?.items.length ?? 0

  return (
    <div className="flex flex-col gap-5">
      <GuestsTabs />
      <PageHeader
        scope="group-wide"
        title="Guests"
        description={
          view === 'duplicates'
            ? duplicates.data
              ? duplicatesLabel(pairs, duplicates.data.more)
              : undefined
            : list.data
              ? `${list.data.total.toLocaleString('en-GB')} ${list.data.total === 1 ? 'guest' : 'guests'} across the group`
              : undefined
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Guest profiles need a connection.
        </p>
      ) : null}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-4 py-3">
          <Segmented
            label="Show"
            hideLabel
            value={view}
            options={[
              { value: 'all', label: 'All' },
              { value: 'vip', label: 'VIP' },
              { value: 'blacklisted', label: 'Blacklisted' },
              {
                value: 'duplicates',
                label: pairs ? `Possible duplicates · ${pairs}` : 'Possible duplicates',
              },
            ]}
            onChange={(next) =>
              onSearch({ view: next === 'all' ? undefined : next, page: undefined })
            }
          />
          {view === 'duplicates' ? null : (
            <SearchBox value={search.q} onChange={(q) => onSearch({ q, page: undefined })} />
          )}
        </div>
        {view === 'duplicates' ? (
          <Duplicates
            pairs={duplicates.data?.items}
            loading={duplicates.isPending}
            failed={duplicates.isError && !duplicates.data}
            retrying={duplicates.isFetching}
            onRetry={() => duplicates.refetch()}
          />
        ) : list.isPending ? (
          <RowsSkeleton rows={8} label="Loading guests" />
        ) : !list.data ? (
          <div className="flex flex-col gap-2 p-4">
            <p className="font-medium">Couldn't load guests.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : list.data.items.length === 0 ? (
          search.q || view !== 'all' ? (
            <EmptyState
              icon={SearchX}
              className="m-4 border-dashed shadow-none"
              action={
                <Button
                  className="max-lg:h-11"
                  onClick={() => onSearch({ q: undefined, view: undefined, page: undefined })}
                >
                  Clear filters
                </Button>
              }
            >
              {search.q ? `No guests match “${search.q}”.` : 'No guests match this filter.'}
            </EmptyState>
          ) : (
            <EmptyState icon={Users} tone="brand" className="m-4 border-dashed shadow-none">
              No guests yet. Guests appear here when you book them.
            </EmptyState>
          )
        ) : (
          <ScrollRegion label="Guests" className="md:overflow-x-auto">
            <GuestsTable rows={list.data.items} dimmed={list.isPlaceholderData} />
          </ScrollRegion>
        )}
      </Card>
      {view !== 'duplicates' && list.data ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={list.data.total}
          onPage={(next) => onSearch({ page: next }, { push: true })}
        />
      ) : null}
    </div>
  )
}

function Badges({ row }: { row: Pick<GuestListRow, 'vip' | 'blacklisted'> }) {
  return (
    <>
      {row.vip ? <StatusBadge tone="amber">VIP</StatusBadge> : null}
      {row.blacklisted ? <StatusBadge tone="rose">Blacklisted</StatusBadge> : null}
    </>
  )
}

function GuestsTable({ rows, dimmed }: { rows: readonly GuestListRow[]; dimmed: boolean }) {
  return (
    <table
      className={cn(
        'w-full border-separate border-spacing-0 text-left transition-opacity max-md:block',
        dimmed && 'opacity-60',
      )}
    >
      <thead className="max-md:sr-only">
        <tr>
          <th scope="col" className={cn(TH, 'pl-5')}>
            Guest
          </th>
          <th scope="col" className={TH}>
            Contact
          </th>
          <th scope="col" className={TH}>
            Last stay
          </th>
          <th scope="col" className={cn(TH, 'pr-5 text-right')}>
            Stays
          </th>
        </tr>
      </thead>
      <tbody className="max-md:block max-md:divide-y max-md:divide-border">
        {rows.map((row) => (
          <tr
            key={row.id}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest('a')) return
              event.currentTarget.querySelector('a')?.click()
            }}
            className="group/row cursor-pointer hover:bg-surface-2/60 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-1 max-md:px-4 max-md:py-3 md:[&>td]:border-b md:[&>td]:border-border md:last:[&>td]:border-0"
          >
            <td className={cn(TD, 'pl-5 max-md:basis-full')}>
              <Link
                to="/guests/$guestId"
                params={{ guestId: row.id }}
                className="flex min-h-11 min-w-0 flex-wrap items-center gap-2 font-medium group-hover/row:text-pri-ink md:min-h-0"
              >
                <span className="truncate">{fullName(row)}</span>
                <Badges row={row} />
                <ChevronRight
                  className="ml-auto size-4 flex-none text-text-3 md:hidden"
                  aria-hidden="true"
                />
              </Link>
            </td>
            <td className={cn(TD, 'num text-sm text-text-2 max-md:basis-full')}>
              {contactLine(row)}
            </td>
            <td className={cn(TD, 'num text-sm text-text-2 max-md:grow')}>{lastStayLine(row)}</td>
            <td className={cn(TD, 'num pr-5 text-right text-sm whitespace-nowrap text-text-2')}>
              <span className="md:hidden">{staysLabel(row.stays)}</span>
              <span className="max-md:hidden">{row.stays}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Duplicates({
  pairs,
  loading,
  failed,
  retrying,
  onRetry,
}: {
  pairs: readonly DuplicatePair[] | undefined
  loading: boolean
  failed: boolean
  retrying: boolean
  onRetry: () => void
}) {
  if (loading) return <RowsSkeleton rows={4} label="Looking for duplicates" />
  if (failed || !pairs) {
    return (
      <div className="flex flex-col gap-2 p-4">
        <p className="font-medium">Couldn't look for duplicates.</p>
        <LoadError onRetry={onRetry} retrying={retrying} />
      </div>
    )
  }
  if (pairs.length === 0) {
    return (
      <EmptyState icon={CopyCheck} tone="brand" className="m-4 border-dashed shadow-none">
        No possible duplicates.
      </EmptyState>
    )
  }
  return (
    <ul className="divide-y divide-border">
      {pairs.map((pair) => (
        <li
          key={`${pair.a.id}-${pair.b.id}`}
          className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5"
        >
          <div className="flex min-w-0 grow basis-72 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2 font-medium">
              <span className="break-words">{fullName(pair.a)}</span>
              <span className="text-text-3" aria-hidden="true">
                ↔
              </span>
              <span className="sr-only">and</span>
              <span className="break-words">{fullName(pair.b)}</span>
            </span>
            <span className="text-sm text-text-2">
              {pair.reasons.map((r) => DUPLICATE_REASON_LABELS[r]).join(' · ')}
              {pair.reasons.includes('phone') && pair.a.maskedPhone ? ` ${pair.a.maskedPhone}` : ''}{' '}
              · {pair.a.stays} + {pair.b.stays} stays
            </span>
          </div>
          <Link
            to="/guests/merge"
            search={{ a: pair.a.id, b: pair.b.id }}
            className="inline-flex h-11 items-center rounded-sm border border-border-strong bg-surface px-3 font-medium hover:bg-surface-2 lg:h-8"
            aria-label={`Compare ${fullName(pair.a)} and ${fullName(pair.b)}`}
          >
            Compare
          </Link>
        </li>
      ))}
    </ul>
  )
}

function SearchBox({
  value,
  onChange,
}: {
  value: string | undefined
  onChange: (q: string | undefined) => void
}) {
  const [text, setText] = useState(value ?? '')
  // Cleared or changed from outside (Clear filters, the back button); not while typing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to the address only.
  useEffect(() => {
    if ((value ?? '') !== text.trim()) setText(value ?? '')
  }, [value])
  useEffect(() => {
    const timer = setTimeout(() => {
      const q = text.trim() || undefined
      if (q !== value) onChange(q)
    }, 300)
    return () => clearTimeout(timer)
  }, [text, value, onChange])
  return (
    <label
      htmlFor="guest-search"
      className="relative flex min-w-0 grow basis-56 items-center sm:max-w-xs"
    >
      <span className="sr-only">Search by name, phone or email</span>
      <Search
        className="pointer-events-none absolute left-2.5 size-4 text-text-3"
        aria-hidden="true"
      />
      <Input
        id="guest-search"
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Search by name, phone or email"
        className="h-11 pl-8 lg:h-8"
      />
    </label>
  )
}
