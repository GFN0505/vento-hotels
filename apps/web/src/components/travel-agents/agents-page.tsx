// Guests › Travel agents (spec: stage-4-travel-agents, "User flow" 1; pattern: the corporate accounts
// list). The group's agencies, the same whichever hotel is chosen; the bookings count covers the
// hotels the member may read. Active and Archived, search and page live in the URL; New travel agent
// (N) for corporate.manage. Needs a connection to change anything.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type AgentRow, formatCommission } from '@vento/shared'
import { ChevronRight, Plane, Plus, Search, SearchX, WifiOff } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { CORPORATE_READ, typing } from '@/components/corporate/permissions'
import { GuestsTabs } from '@/components/guests/guests-tabs'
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
import { bookingsLabel, plansLabel } from './format'
import type { AgentsSearch, OnSearch } from './search'

const AgentSheet = lazy(() => import('./agent-sheet').then((m) => ({ default: m.AgentSheet })))

const PAGE_SIZE = 50
const READ_ONLY = 'Only front desk, sales and managers can see travel agents.'

type Props = { search: AgentsSearch; onSearch: OnSearch<AgentsSearch> }

export function AgentsPage({ search, onSearch }: Props) {
  useScopedTitle('Travel agents', { groupWide: true })
  const me = useMe()
  const online = useOnline()
  const canRead = CORPORATE_READ.some((p) => me.can(p))
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.travelAgents.list.queryOptions({
      input: {
        segment: search.segment ?? 'active',
        q: search.q,
        page,
        pageSize: PAGE_SIZE,
      },
    }),
    enabled: canRead,
    placeholderData: keepPreviousData,
  })
  const canCreate = list.data?.can.create ?? me.can('corporate.manage')
  const openNew = () => onSearch({ sheet: 'new' }, { push: true })

  useEffect(() => {
    if (!canCreate || !online) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return
      if (typing(event.target) || search.sheet || document.querySelector('dialog[open]')) return
      event.preventDefault()
      onSearch({ sheet: 'new' }, { push: true })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canCreate, online, search.sheet, onSearch])

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading travel agents" />
  if (!canRead) return <NoAccess what="travel agents" ask={READ_ONLY} />
  const data = list.data
  const filtered = Boolean(search.q) || Boolean(search.segment)

  return (
    <div className="flex flex-col gap-5">
      <GuestsTabs />
      <PageHeader
        scope="group-wide"
        title="Travel agents"
        description={
          data
            ? `${data.total.toLocaleString('en-GB')} ${data.total === 1 ? 'agency' : 'agencies'} across the group`
            : undefined
        }
        actions={
          canCreate ? (
            <Button
              variant="primary"
              size="lg"
              className="max-lg:h-11"
              disabled={!online}
              title={online ? undefined : 'Changes need a connection.'}
              aria-keyshortcuts="N"
              onClick={openNew}
            >
              <Plus className="size-4" aria-hidden="true" />
              New travel agent
              <kbd className="ml-1 hidden rounded-[4px] bg-white/20 px-1.5 text-xs lg:inline">
                N
              </kbd>
            </Button>
          ) : undefined
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Showing travel agents as last loaded; changes need a connection.
        </p>
      ) : null}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-4 py-3">
          <Segmented
            label="Show"
            hideLabel
            value={search.segment ?? 'active'}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'archived', label: 'Archived' },
            ]}
            onChange={(next) =>
              onSearch({ segment: next === 'archived' ? 'archived' : undefined, page: undefined })
            }
          />
          <SearchBox value={search.q} onChange={(q) => onSearch({ q, page: undefined })} />
        </div>
        {list.isPending ? (
          <RowsSkeleton rows={6} label="Loading travel agents" />
        ) : !data ? (
          <div className="flex flex-col gap-2 p-4">
            <p className="font-medium">Couldn't load travel agents.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          filtered && !data.none ? (
            <EmptyState
              icon={SearchX}
              className="m-4 border-dashed shadow-none"
              action={
                <Button
                  className="max-lg:h-11"
                  onClick={() => onSearch({ q: undefined, segment: undefined, page: undefined })}
                >
                  Clear filters
                </Button>
              }
            >
              {search.q ? `No travel agents match “${search.q}”.` : 'No archived travel agents.'}
            </EmptyState>
          ) : (
            <EmptyState
              icon={Plane}
              tone="brand"
              className="m-4 border-dashed shadow-none"
              action={
                canCreate && online ? (
                  <Button variant="primary" className="max-lg:h-11" onClick={openNew}>
                    <Plus className="size-4" aria-hidden="true" />
                    New travel agent
                  </Button>
                ) : undefined
              }
            >
              No travel agents yet. Add the agencies that book rooms for their clients.
            </EmptyState>
          )
        ) : (
          <ScrollRegion label="Travel agents" className="md:overflow-x-auto">
            <AgentsTable rows={data.items} dimmed={list.isPlaceholderData} />
          </ScrollRegion>
        )}
      </Card>
      {data ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={data.total}
          onPage={(next) => onSearch({ page: next }, { push: true })}
        />
      ) : null}
      {search.sheet === 'new' && canCreate ? (
        <Suspense fallback={null}>
          <AgentSheet onClose={() => onSearch({ sheet: undefined })} />
        </Suspense>
      ) : null}
    </div>
  )
}

function AgentsTable({ rows, dimmed }: { rows: readonly AgentRow[]; dimmed: boolean }) {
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
            Agency
          </th>
          <th scope="col" className={TH}>
            Contact
          </th>
          <th scope="col" className={TH}>
            Commission
          </th>
          <th scope="col" className={TH}>
            Linked plans
          </th>
          <th scope="col" className={cn(TH, 'pr-5 text-right')}>
            Bookings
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
                to="/guests/agents/$agentId"
                params={{ agentId: row.id }}
                className="flex min-h-11 min-w-0 flex-wrap items-center gap-2 font-medium group-hover/row:text-pri-ink md:min-h-0"
              >
                <span className="truncate">{row.name}</span>
                {row.archived ? <StatusBadge tone="slate">Archived</StatusBadge> : null}
                <ChevronRight
                  className="ml-auto size-4 flex-none text-text-3 md:hidden"
                  aria-hidden="true"
                />
              </Link>
            </td>
            <td className={cn(TD, 'text-sm text-text-2 max-md:basis-full')}>
              {[row.contactName, row.maskedPhone].filter(Boolean).join(' · ') || '—'}
            </td>
            <td className={cn(TD, 'num text-sm text-text-2')}>
              {formatCommission(row.commissionPercent) ?? '—'}
            </td>
            <td className={cn(TD, 'num text-sm text-text-2')}>
              <span className="md:hidden">{plansLabel(row.linkedPlans)}</span>
              <span className="max-md:hidden">{row.linkedPlans}</span>
            </td>
            <td className={cn(TD, 'num pr-5 text-right text-sm whitespace-nowrap text-text-2')}>
              <span className="md:hidden">{bookingsLabel(row.bookings)}</span>
              <span className="max-md:hidden">{row.bookings}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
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
      htmlFor="agents-search"
      className="relative flex min-w-0 grow basis-56 items-center sm:max-w-xs"
    >
      <span className="sr-only">Search travel agents by name</span>
      <Search
        className="pointer-events-none absolute left-2.5 size-4 text-text-3"
        aria-hidden="true"
      />
      <Input
        id="agents-search"
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Search by name"
        className="h-11 pl-8 lg:h-8"
      />
    </label>
  )
}
