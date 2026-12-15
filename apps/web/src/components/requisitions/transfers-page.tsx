// Stores › Transfers (spec: stage-5-requisitions.md, "Pages"): stock sent from and to the chosen
// hotel's stores, newest first; To receive here first for the receiving storekeeper. A row opens
// the transfer; New transfer for whoever sends stock.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { TRANSFER_READERS, type TransferRow } from '@vento/shared'
import { ArrowLeftRight, ChevronRight, Plus, SearchX, WifiOff } from 'lucide-react'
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
import { shortDate, transferBadge } from './format'
import { TRANSFER_FILTERS, type TransfersSearch } from './search'

const PAGE_SIZE = 50

type Props = {
  search: TransfersSearch
  onSearch: (patch: TransfersSearch, push?: boolean) => void
}

export function TransfersPage({ search, onSearch }: Props) {
  useScopedTitle('Transfers')
  const me = useMe()
  const online = useOnline()
  const navigate = useNavigate()
  const { scope } = useProperty()
  const canRead = TRANSFER_READERS.some((p) => me.can(p))
  const propertyId = scope?.kind === 'hotel' ? scope.hotel.id : undefined
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.transfers.list.queryOptions({
      input: { propertyId: propertyId ?? '', filter: search.filter, page, pageSize: PAGE_SIZE },
    }),
    enabled: canRead && Boolean(propertyId),
    placeholderData: keepPreviousData,
  })
  const canSend = list.data?.can.send ?? me.can('stock.transfer')

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading transfers" />
  if (!canRead) {
    return (
      <NoAccess
        what="transfers"
        ask="Only the storekeeper, the F&B manager, the GM and finance see transfers."
      />
    )
  }
  if (scope?.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <BackToStores />
        <PageHeader scope="pick" title="Transfers" />
        <PickHotel title="Transfers go from one hotel's stores. Pick a hotel." />
      </div>
    )
  }
  const openNew = () => void navigate({ to: '/stores/transfers/new' })
  const data = list.data
  return (
    <div className="flex flex-col gap-5">
      <BackToStores />
      <PageHeader
        title="Transfers"
        description="Stock sent between stores, here or at another hotel of the same company."
        actions={
          canSend ? (
            <Button
              variant="primary"
              size="lg"
              className="max-lg:h-11"
              disabled={!online}
              title={online ? undefined : 'Changes need a connection.'}
              onClick={openNew}
            >
              <Plus className="size-4" aria-hidden="true" />
              New transfer
            </Button>
          ) : undefined
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Showing transfers as last loaded; sending and receiving need a connection.
        </p>
      ) : null}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 sm:max-w-xs">
          <SelectField
            label="Show"
            value={search.filter ?? ''}
            options={TRANSFER_FILTERS}
            onChange={(event) =>
              onSearch({
                filter: (event.target.value || undefined) as TransfersSearch['filter'],
                page: undefined,
              })
            }
          />
        </div>
        {list.isPending ? (
          <RowsSkeleton rows={5} label="Loading transfers" />
        ) : !data ? (
          <div className="flex flex-col gap-2 p-4">
            <p className="font-medium">Couldn't load transfers.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          search.filter ? (
            <EmptyState
              icon={SearchX}
              className="m-4 border-dashed shadow-none"
              action={
                <Button className="max-lg:h-11" onClick={() => onSearch({ filter: undefined })}>
                  Show all transfers
                </Button>
              }
            >
              No transfers here.
            </EmptyState>
          ) : (
            <EmptyState
              icon={ArrowLeftRight}
              tone="brand"
              className="m-4 border-dashed shadow-none"
              action={
                canSend && online ? (
                  <Button variant="primary" className="max-lg:h-11" onClick={openNew}>
                    <Plus className="size-4" aria-hidden="true" />
                    New transfer
                  </Button>
                ) : undefined
              }
            >
              No transfers yet. Send stock to another store when one runs short.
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

function Row({ row }: { row: TransferRow }) {
  const badge = transferBadge(row.status, row.shortQuantity)
  const between = row.from.propertyId !== row.to.propertyId
  const route = row.incoming
    ? `From ${row.from.hotelName} · ${row.from.storeName}`
    : `${row.from.storeName} → ${between ? `${row.to.hotelName} · ` : ''}${row.to.storeName}`
  return (
    <li>
      <Link
        to="/stores/transfers/$transferId"
        params={{ transferId: row.id }}
        className="group/row flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-surface-2/60"
      >
        <span className="min-w-0 grow">
          <span className="block truncate font-medium group-hover/row:text-pri-ink">
            {`${row.number} · ${route}`}
          </span>
          <span className="num block truncate text-sm text-text-2">
            {[
              `${row.lines} ${row.lines === 1 ? 'item' : 'items'}`,
              `sent ${shortDate(row.sentDate)}`,
            ].join(' · ')}
          </span>
        </span>
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
        <ChevronRight className="size-4 flex-none text-text-3" aria-hidden="true" />
      </Link>
    </li>
  )
}
