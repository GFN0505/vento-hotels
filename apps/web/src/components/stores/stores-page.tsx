// Stores (spec: stage-5-stores.md, "User flow" 1): the chosen hotel's stores with their items, value
// and how many are at or below their reorder level; a count waiting for approval; the hotel's count
// approval limit; and, for finance, "Stores ₦… · ledger ₦… · difference ₦…" per stock account.
// Someone who only counts sees names and item counts, never a value (the count is blind).
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  belowReorderWords,
  onTheWayWords,
  REQUISITION_READERS,
  STORE_KIND_LABELS,
  type StoreSummary,
  type StoresLedgerLine,
  TRANSFER_READERS,
} from '@vento/shared'
import {
  ArrowLeftRight,
  ChevronRight,
  ClipboardList,
  Package,
  Plus,
  Scale,
  Truck,
  WifiOff,
} from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { naira, signedNaira } from './format'

const NewStoreDialog = lazy(() =>
  import('./store-dialogs').then((m) => ({ default: m.NewStoreDialog })),
)
const LimitDialog = lazy(() => import('./store-dialogs').then((m) => ({ default: m.LimitDialog })))

const READERS = ['stock.setup', 'stock.count', 'stock.approve_count', 'ledger.view'] as const
const ORDER_READERS = [
  'purchase_order.raise',
  'purchase_order.approve',
  'stock.receive',
  'ledger.view',
] as const

export function StoresPage() {
  useScopedTitle('Stores')
  const me = useMe()
  const online = useOnline()
  const navigate = useNavigate()
  const { scope } = useProperty()
  const [dialog, setDialog] = useState<'store' | 'limit'>()
  const canRead = READERS.some((p) => me.can(p))
  const propertyId = scope?.kind === 'hotel' ? scope.hotel.id : undefined
  const view = useQuery({
    ...orpc.stores.overview.queryOptions({ input: { propertyId: propertyId ?? '' } }),
    enabled: canRead && Boolean(propertyId),
  })

  if (me.isPending) return <RowsSkeleton rows={5} label="Loading stores" />
  if (!canRead) {
    return (
      <NoAccess
        what="stores"
        ask="Only the storekeeper, the F&B manager, the GM and finance see stores. Ask your GM."
      />
    )
  }
  if (scope?.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader scope="pick" title="Stores" />
        <PickHotel title="Each hotel keeps its own stores. Pick a hotel." />
      </div>
    )
  }
  const data = view.data
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Stores"
        description={data ? data.hotelName : undefined}
        actions={
          <>
            {REQUISITION_READERS.some((p) => me.can(p)) ? (
              <Button
                size="lg"
                className="max-lg:h-11"
                onClick={() => void navigate({ to: '/stores/requisitions' })}
              >
                <ClipboardList className="size-4" aria-hidden="true" />
                Requisitions
              </Button>
            ) : null}
            {TRANSFER_READERS.some((p) => me.can(p)) ? (
              <Button
                size="lg"
                className="max-lg:h-11"
                onClick={() => void navigate({ to: '/stores/transfers' })}
              >
                <ArrowLeftRight className="size-4" aria-hidden="true" />
                Transfers
              </Button>
            ) : null}
            {ORDER_READERS.some((p) => me.can(p)) ? (
              <Button
                size="lg"
                className="max-lg:h-11"
                onClick={() => void navigate({ to: '/stores/orders' })}
              >
                <Truck className="size-4" aria-hidden="true" />
                Purchase orders
              </Button>
            ) : null}
            <Button
              size="lg"
              className="max-lg:h-11"
              onClick={() => void navigate({ to: '/stores/items' })}
            >
              <Package className="size-4" aria-hidden="true" />
              Items
            </Button>
            {data?.canSetUp ? (
              <Button
                variant="primary"
                size="lg"
                className="max-lg:h-11"
                disabled={!online}
                onClick={() => setDialog('store')}
              >
                <Plus className="size-4" aria-hidden="true" />
                Add store
              </Button>
            ) : null}
          </>
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Showing stores as last loaded; counts and changes need a connection.
        </p>
      ) : null}
      {view.isPending ? (
        <RowsSkeleton rows={4} label="Loading stores" />
      ) : !data ? (
        <div className="flex flex-col gap-2">
          <p className="font-medium">Couldn't load the stores.</p>
          <LoadError onRetry={() => view.refetch()} retrying={view.isFetching} />
        </div>
      ) : (
        <>
          {data.stores.length === 0 ? (
            <EmptyState
              icon={Package}
              tone="brand"
              action={
                data.canSetUp ? (
                  <Button variant="primary" disabled={!online} onClick={() => setDialog('store')}>
                    Add store
                  </Button>
                ) : undefined
              }
            >
              {data.canSetUp
                ? "Add the hotel's first store."
                : 'This hotel has no stores yet. Ask the storekeeper to add them.'}
            </EmptyState>
          ) : (
            <Card className="overflow-hidden">
              <ul className="divide-y divide-border">
                {data.stores.map((store) => (
                  <StoreRow key={store.id} store={store} />
                ))}
              </ul>
            </Card>
          )}
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-2">
            <span className="flex items-center gap-2">
              <Scale className="size-4 flex-none" aria-hidden="true" />
              {`A count more than ${naira(data.countLimit)} short or over waits for the GM or finance.`}
            </span>
            {data.canChangeLimit ? (
              <Button
                variant="ghost"
                size="sm"
                className="max-lg:h-11"
                disabled={!online}
                onClick={() => setDialog('limit')}
              >
                Change limit
              </Button>
            ) : null}
          </p>
          {data.ledger && data.ledger.length > 0 ? <LedgerCard lines={data.ledger} /> : null}
        </>
      )}
      {dialog && propertyId ? (
        <Suspense fallback={null}>
          {dialog === 'store' ? (
            <NewStoreDialog propertyId={propertyId} onClose={() => setDialog(undefined)} />
          ) : (
            <LimitDialog
              propertyId={propertyId}
              limit={data?.countLimit ?? '0.00'}
              onClose={() => setDialog(undefined)}
            />
          )}
        </Suspense>
      ) : null}
    </div>
  )
}

function StoreRow({ store }: { store: StoreSummary }) {
  const below = store.belowReorder ?? 0
  return (
    <li>
      <Link
        to="/stores/$storeId"
        params={{ storeId: store.id }}
        className="group/row flex min-h-11 items-center gap-4 px-5 py-3 hover:bg-surface-2/60"
      >
        <span className="min-w-0 grow">
          <span className="block truncate font-medium group-hover/row:text-pri-ink">
            {store.name}
          </span>
          <span className="block text-sm text-text-2">
            {[
              STORE_KIND_LABELS[store.kind],
              `${store.items} ${store.items === 1 ? 'item' : 'items'}`,
              store.archived ? 'Archived' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {below > 0 || store.waiting ? (
            <span className="mt-1 flex flex-wrap gap-2">
              {below > 0 ? (
                <StatusBadge tone="amber">{belowReorderWords(below)}</StatusBadge>
              ) : null}
              {store.waiting ? (
                <StatusBadge tone="blue">Count waiting for approval</StatusBadge>
              ) : null}
            </span>
          ) : null}
        </span>
        {store.value !== null ? (
          <span className="num font-medium whitespace-nowrap">{naira(store.value)}</span>
        ) : null}
        <ChevronRight className="size-4 flex-none text-text-3" aria-hidden="true" />
      </Link>
    </li>
  )
}

// Finance's check: what the stores hold at average cost, and what is on the way between them,
// against each stock account's balance.
function LedgerCard({ lines }: { lines: StoresLedgerLine[] }) {
  return (
    <Card className="overflow-hidden">
      <h2 className="border-b border-border px-5 py-3 font-semibold">Stores and the ledger</h2>
      <ul className="divide-y divide-border">
        {lines.map((line) => {
          const off = line.difference !== '0.00'
          return (
            <li
              key={line.accountNumber}
              className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3"
            >
              <span className="min-w-0 grow">
                <span className="block font-medium">{`${line.accountNumber} ${line.accountName}`}</span>
                <span className="num block text-sm text-text-2">
                  {onTheWayWords(line.stores, line.onTheWay, line.ledger)}
                </span>
              </span>
              <span
                className={cn('num font-medium whitespace-nowrap', off ? 'text-am' : 'text-em')}
              >
                {off ? `Difference ${signedNaira(line.difference)}` : 'Agrees'}
              </span>
            </li>
          )
        })}
      </ul>
      <p className="border-t border-border px-5 py-3 text-sm text-text-2">
        {`${lines[0]?.companyName ?? ''}, all its hotels. A difference is corrected with a count or a journal.`}
      </p>
    </Card>
  )
}
