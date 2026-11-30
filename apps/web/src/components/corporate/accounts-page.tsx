// Corporate accounts (design #10; spec "Corporate accounts list"): a group page that follows the
// hotel switch. One hotel shows the accounts with a rate or an invoice there, and that hotel's
// figures; All hotels shows every account with figures across every company. Segments, search and
// page live in the URL; New corporate account (N) for corporate.manage.
import { useQuery } from '@tanstack/react-query'
import { ACCOUNT_SEGMENTS, type AccountSegment } from '@vento/shared'
import { Landmark, Plus, Search, SearchX } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useProperty } from '@/components/shell/property-context'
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
import { orpc } from '@/lib/api'
import { useMe } from '@/lib/me'
import { keepWithinHotel, scopeName, scopePropertyId } from '@/lib/scope'
import { useOnline } from '@/offline/connection'
import { AccountsTable } from './accounts-table'
import { CorporateOffline } from './corporate-offline'
import { CORPORATE_READ, typing } from './permissions'
import type { AccountsSearch, OnSearch } from './search'
import { ListSkeleton, LoadProblem } from './states'

const AccountSheet = lazy(() =>
  import('./account-sheet').then((module) => ({ default: module.AccountSheet })),
)

const PAGE_SIZE = 50
const SEGMENT_LABELS: Record<AccountSegment, string> = {
  all: 'All',
  owes: 'Owes',
  over: 'Over limit',
  archived: 'Archived',
}

type Props = { search: AccountsSearch; onSearch: OnSearch<AccountsSearch> }

export function AccountsPage({ search, onSearch }: Props) {
  const me = useMe()
  const online = useOnline()
  const { scope } = useProperty()
  useScopedTitle('Corporate accounts')
  const propertyId = scopePropertyId(scope)
  const page = search.page ?? 1
  const canRead = CORPORATE_READ.some((permission) => me.can(permission))
  const list = useQuery({
    ...orpc.corporate.list.queryOptions({
      input: {
        propertyId,
        segment: search.segment ?? 'all',
        q: search.q,
        page,
        pageSize: PAGE_SIZE,
      },
    }),
    enabled: canRead && scope !== undefined,
    placeholderData: keepWithinHotel(propertyId),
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

  if (me.isPending) return <ListSkeleton />
  if (!canRead) {
    return (
      <NoAccess
        what="corporate accounts"
        ask="Only front desk, sales and managers can see corporate accounts."
      />
    )
  }
  const where = scope ? scopeName(scope) : ''
  const data = list.data
  const filtered = Boolean(search.q) || Boolean(search.segment)

  return (
    <div className="flex flex-col gap-5">
      <CorporateOffline savedAt={list.dataUpdatedAt} />
      <PageHeader
        title="Corporate accounts"
        description={
          data
            ? `${data.total.toLocaleString('en-GB')} ${data.total === 1 ? 'account' : 'accounts'}${scope?.kind === 'hotel' ? ` with a rate or an invoice at ${where}` : ' across the group'}`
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
              New corporate account
              <kbd className="ml-1 hidden rounded-[4px] bg-white/20 px-1.5 text-xs lg:inline">
                N
              </kbd>
            </Button>
          ) : undefined
        }
      />
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-4 py-3">
          <Segmented
            label="Show"
            hideLabel
            value={search.segment ?? 'all'}
            options={ACCOUNT_SEGMENTS.map((value) => ({ value, label: SEGMENT_LABELS[value] }))}
            onChange={(next) =>
              onSearch({ segment: next === 'all' ? undefined : next, page: undefined })
            }
          />
          <SearchBox value={search.q} onChange={(q) => onSearch({ q, page: undefined })} />
        </div>
        {list.isPending || !scope ? (
          <ListSkeleton bare />
        ) : !data ? (
          <LoadProblem
            error={list.error}
            fallback="Corporate accounts didn't load. Try again."
            onRetry={() => list.refetch()}
            retrying={list.isFetching}
          />
        ) : data.items.length === 0 ? (
          <Empty
            none={data.none}
            filtered={filtered}
            where={where}
            hotel={scope.kind === 'hotel'}
            canCreate={canCreate && online}
            onNew={openNew}
            onClear={() => onSearch({ q: undefined, segment: undefined, page: undefined })}
          />
        ) : (
          <ScrollRegion label="Corporate accounts" className="md:overflow-x-auto">
            <AccountsTable
              rows={data.items}
              figures={data.canSeeFigures}
              showCompanies={scope.kind === 'all'}
              dimmed={list.isPlaceholderData}
              hotelId={propertyId}
            />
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
          <AccountSheet onClose={() => onSearch({ sheet: undefined })} />
        </Suspense>
      ) : null}
    </div>
  )
}

function Empty(props: {
  none: boolean
  filtered: boolean
  where: string
  hotel: boolean
  canCreate: boolean
  onNew: () => void
  onClear: () => void
}) {
  const shell = 'm-4 border-dashed shadow-none'
  if (props.filtered) {
    return (
      <EmptyState
        icon={SearchX}
        className={shell}
        action={
          <Button className="max-lg:h-11" onClick={props.onClear}>
            Clear filters
          </Button>
        }
      >
        No accounts match these filters.
      </EmptyState>
    )
  }
  if (props.none || !props.hotel) {
    return (
      <EmptyState
        icon={Landmark}
        tone="brand"
        className={shell}
        action={
          props.canCreate ? (
            <Button variant="primary" className="max-lg:h-11" onClick={props.onNew}>
              <Plus className="size-4" aria-hidden="true" />
              New corporate account
            </Button>
          ) : undefined
        }
      >
        No corporate accounts yet. A corporate account holds a company's rates, credit limit and
        what it owes.
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={Landmark} tone="brand" className={shell}>
      No corporate accounts use {props.where} yet. Accounts appear here once they have a rate or an
      invoice at {props.where}.
    </EmptyState>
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
      htmlFor="corporate-search"
      className="relative flex min-w-0 grow basis-56 items-center sm:max-w-xs"
    >
      <span className="sr-only">Search by name, account number or TIN</span>
      <Search
        className="pointer-events-none absolute left-2.5 size-4 text-text-3"
        aria-hidden="true"
      />
      <Input
        id="corporate-search"
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Search by name, account number or TIN"
        className="h-11 pl-8 lg:h-8"
      />
    </label>
  )
}
