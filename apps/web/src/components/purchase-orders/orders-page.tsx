// Stores › Purchase orders (spec: stage-5-purchase-orders.md, "Pages"): the chosen hotel's orders,
// newest first, filtered by status and paged by the server. A row opens the order; New order (N)
// for whoever raises orders. Needs a connection to change anything.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { expectedWords, type PurchaseOrderRow, type PurchaseOrderStatus } from '@vento/shared'
import { ChevronLeft, ChevronRight, Plus, SearchX, Truck, WifiOff } from 'lucide-react'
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
import { naira, orderBadge, shortDate } from './format'
import { ORDER_FILTERS, type OrdersSearch } from './search'

const PAGE_SIZE = 50
const READERS = [
  'purchase_order.raise',
  'purchase_order.approve',
  'stock.receive',
  'ledger.view',
] as const

type Props = { search: OrdersSearch; onSearch: (patch: OrdersSearch, push?: boolean) => void }

export function OrdersPage({ search, onSearch }: Props) {
  useScopedTitle('Purchase orders')
  const me = useMe()
  const online = useOnline()
  const navigate = useNavigate()
  const { scope } = useProperty()
  const canRead = READERS.some((p) => me.can(p))
  const propertyId = scope?.kind === 'hotel' ? scope.hotel.id : undefined
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.purchaseOrders.list.queryOptions({
      input: { propertyId: propertyId ?? '', status: search.status, page, pageSize: PAGE_SIZE },
    }),
    enabled: canRead && Boolean(propertyId),
    placeholderData: keepPreviousData,
  })
  const canRaise = list.data?.can.raise ?? me.can('purchase_order.raise')
  const openNew = () => void navigate({ to: '/stores/orders/new' })

  useEffect(() => {
    if (!canRaise || !online) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return
      if (typing(event.target) || document.querySelector('dialog[open]')) return
      event.preventDefault()
      void navigate({ to: '/stores/orders/new' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canRaise, online, navigate])

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading purchase orders" />
  if (!canRead) {
    return (
      <NoAccess
        what="purchase orders"
        ask="Only the storekeeper, the F&B manager, the GM and finance see purchase orders."
      />
    )
  }
  if (scope?.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <BackToStores />
        <PageHeader scope="pick" title="Purchase orders" />
        <PickHotel title="Each hotel orders for its own stores. Pick a hotel." />
      </div>
    )
  }
  const data = list.data
  return (
    <div className="flex flex-col gap-5">
      <BackToStores />
      <PageHeader
        title="Purchase orders"
        description="Orders to suppliers, approved within each person's limit, and what came in."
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
              New order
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
          You're offline. Showing orders as last loaded; receiving and changes need a connection.
        </p>
      ) : null}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 sm:max-w-xs">
          <SelectField
            label="Status"
            value={search.status ?? ''}
            options={ORDER_FILTERS}
            onChange={(event) =>
              onSearch({
                status: (event.target.value || undefined) as PurchaseOrderStatus | undefined,
                page: undefined,
              })
            }
          />
        </div>
        {list.isPending ? (
          <RowsSkeleton rows={5} label="Loading purchase orders" />
        ) : !data ? (
          <div className="flex flex-col gap-2 p-4">
            <p className="font-medium">Couldn't load purchase orders.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          search.status ? (
            <EmptyState
              icon={SearchX}
              className="m-4 border-dashed shadow-none"
              action={
                <Button className="max-lg:h-11" onClick={() => onSearch({ status: undefined })}>
                  Show all orders
                </Button>
              }
            >
              No orders with this status.
            </EmptyState>
          ) : (
            <EmptyState
              icon={Truck}
              tone="brand"
              className="m-4 border-dashed shadow-none"
              action={
                canRaise && online ? (
                  <Button variant="primary" className="max-lg:h-11" onClick={openNew}>
                    <Plus className="size-4" aria-hidden="true" />
                    New order
                  </Button>
                ) : undefined
              }
            >
              No purchase orders yet. Raise one when an item is low.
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
              <OrderRow key={row.id} row={row} />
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

function BackToStores() {
  return (
    <Link
      to="/stores"
      className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
    >
      <ChevronLeft className="size-4" aria-hidden="true" />
      Stores
    </Link>
  )
}

function OrderRow({ row }: { row: PurchaseOrderRow }) {
  const badge = orderBadge(row.status)
  return (
    <li>
      <Link
        to="/stores/orders/$orderId"
        params={{ orderId: row.id }}
        className="group/row flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-surface-2/60"
      >
        <span className="min-w-0 grow">
          <span className="block truncate font-medium group-hover/row:text-pri-ink">
            {`${row.number ?? 'Draft'} · ${row.supplierName}`}
          </span>
          <span className="num block truncate text-sm text-text-2">
            {[
              row.storeName,
              `${row.lines} ${row.lines === 1 ? 'item' : 'items'}`,
              shortDate(row.orderDate),
              row.status === 'received' || row.status === 'closed' || row.status === 'cancelled'
                ? null
                : expectedWords(row.expectedDate),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
        <span className="num font-medium whitespace-nowrap">{naira(row.total)}</span>
        <ChevronRight className="size-4 flex-none text-text-3" aria-hidden="true" />
      </Link>
    </li>
  )
}
