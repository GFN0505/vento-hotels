// Stores › Requisitions (spec: stage-5-requisitions.md, "Pages"): the chosen hotel's requisitions,
// newest first, filtered by status (To approve, To issue) and paged by the server. A row opens the
// requisition; New requisition (N) for whoever raises them. Needs a connection to change anything.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  REQUISITION_DEPARTMENT_LABELS,
  REQUISITION_READERS,
  type RequisitionRow,
  type RequisitionStatus,
} from '@vento/shared'
import { ChevronRight, ClipboardList, Plus, SearchX, WifiOff } from 'lucide-react'
import { useEffect } from 'react'
import { typing } from '@/components/corporate/permissions'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { BackToStores } from './back-to-stores'
import { requisitionBadge, shortDate } from './format'
import { REQUISITION_FILTERS, type RequisitionsSearch } from './search'

const PAGE_SIZE = 50

type Props = {
  search: RequisitionsSearch
  onSearch: (patch: RequisitionsSearch, push?: boolean) => void
}

export function RequisitionsPage({ search, onSearch }: Props) {
  useScopedTitle('Requisitions')
  const me = useMe()
  const online = useOnline()
  const navigate = useNavigate()
  const { scope } = useProperty()
  const canRead = REQUISITION_READERS.some((p) => me.can(p))
  const propertyId = scope?.kind === 'hotel' ? scope.hotel.id : undefined
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.requisitions.list.queryOptions({
      input: { propertyId: propertyId ?? '', status: search.status, page, pageSize: PAGE_SIZE },
    }),
    enabled: canRead && Boolean(propertyId),
    placeholderData: keepPreviousData,
  })
  const canRaise = list.data?.can.raise ?? me.can('requisition.raise')

  useEffect(() => {
    if (!canRaise || !online) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return
      if (typing(event.target) || document.querySelector('dialog[open]')) return
      event.preventDefault()
      void navigate({ to: '/stores/requisitions/new' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canRaise, online, navigate])

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading requisitions" />
  if (!canRead) {
    return (
      <NoAccess
        what="requisitions"
        ask="Only heads of department, the storekeeper, the GM and finance see requisitions."
      />
    )
  }
  if (scope?.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <BackToStores />
        <PageHeader scope="pick" title="Requisitions" />
        <PickHotel title="Each hotel's departments ask its own stores. Pick a hotel." />
      </div>
    )
  }
  const openNew = () => void navigate({ to: '/stores/requisitions/new' })
  const data = list.data
  return (
    <div className="flex flex-col gap-5">
      <BackToStores />
      <PageHeader
        title="Requisitions"
        description="What departments ask the stores for, approved by someone else and issued by the storekeeper."
        actions={
          canRaise ? (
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
              New requisition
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
          You're offline. Showing requisitions as last loaded; issuing and changes need a
          connection.
        </p>
      ) : null}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 sm:max-w-xs">
          <SelectField
            label="Status"
            value={search.status ?? ''}
            options={REQUISITION_FILTERS}
            onChange={(event) =>
              onSearch({
                status: (event.target.value || undefined) as RequisitionStatus | undefined,
                page: undefined,
              })
            }
          />
        </div>
        {list.isPending ? (
          <RowsSkeleton rows={5} label="Loading requisitions" />
        ) : !data ? (
          <div className="flex flex-col gap-2 p-4">
            <p className="font-medium">Couldn't load requisitions.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          search.status ? (
            <EmptyState
              icon={SearchX}
              className="m-4 border-dashed shadow-none"
              action={
                <Button className="max-lg:h-11" onClick={() => onSearch({ status: undefined })}>
                  Show all requisitions
                </Button>
              }
            >
              No requisitions with this status.
            </EmptyState>
          ) : (
            <EmptyState
              icon={ClipboardList}
              tone="brand"
              className="m-4 border-dashed shadow-none"
              action={
                canRaise && online ? (
                  <Button variant="primary" className="max-lg:h-11" onClick={openNew}>
                    <Plus className="size-4" aria-hidden="true" />
                    New requisition
                  </Button>
                ) : undefined
              }
            >
              No requisitions yet. A department raises one when it needs stock.
            </EmptyState>
          )
        ) : (
          <ul
            className={cn(
              'divide-y divide-border transition-opacity',
              list.isPlaceholderData && 'opacity-60',
            )}
          >
            {data.items.map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </ul>
        )}
      </Card>
      {data ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={data.total}
          onPage={(next) => onSearch({ page: next }, true)}
        />
      ) : null}
    </div>
  )
}

function Row({ row }: { row: RequisitionRow }) {
  const badge = requisitionBadge(row.status)
  return (
    <li>
      <Link
        to="/stores/requisitions/$requisitionId"
        params={{ requisitionId: row.id }}
        className="group/row flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-surface-2/60"
      >
        <span className="min-w-0 grow">
          <span className="block truncate font-medium group-hover/row:text-pri-ink">
            {`${row.number ?? 'Draft'} · ${REQUISITION_DEPARTMENT_LABELS[row.department]}`}
          </span>
          <span className="num block truncate text-sm text-text-2">
            {[
              row.storeName,
              `${row.lines} ${row.lines === 1 ? 'item' : 'items'}`,
              shortDate(row.requestDate),
              row.raisedByName,
            ].join(' · ')}
          </span>
        </span>
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
        <ChevronRight className="size-4 flex-none text-text-3" aria-hidden="true" />
      </Link>
    </li>
  )
}
