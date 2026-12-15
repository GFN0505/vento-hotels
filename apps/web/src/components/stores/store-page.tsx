// One store (spec: stage-5-stores.md, "User flow" 1): items below their reorder level on top
// ("3 items below reorder level", tilapia first), each with on hand, par and reorder level, average
// cost and value; Count; and the store's recent counts. Setting up adds items, levels and opening
// stock. Without quantity visibility (GM, finance, owner have it; the storekeeper doesn't) a member
// sees names, units, levels and the Below reorder level flag, never a quantity or value.
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  belowReorderWords,
  type CountSummary,
  formatStockQuantity,
  formatUnitCost,
  STOCK_CATEGORY_LABELS,
  STORE_KIND_LABELS,
  type StoreLine,
} from '@vento/shared'
import {
  ChevronLeft,
  ClipboardList,
  Package,
  Plus,
  TriangleAlert,
  Truck,
  WifiOff,
} from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { StatTile } from '@/components/ui/stat-tile'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { errorCode } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { countBadge, naira, shortDate, signedNaira } from './format'

const AddItemDialog = lazy(() =>
  import('./store-dialogs').then((m) => ({ default: m.AddItemDialog })),
)
const LevelsDialog = lazy(() =>
  import('./store-dialogs').then((m) => ({ default: m.LevelsDialog })),
)
const OpeningDialog = lazy(() =>
  import('./store-dialogs').then((m) => ({ default: m.OpeningDialog })),
)

type Open = { kind: 'add' } | { kind: 'levels' | 'opening'; line: StoreLine }

export function StorePage({ storeId }: { storeId: string }) {
  const online = useOnline()
  const navigate = useNavigate()
  const me = useMe()
  const [open, setOpen] = useState<Open>()
  const store = useQuery(orpc.stores.get.queryOptions({ input: { storeId } }))
  const data = store.data
  useScopedTitle(data?.name ?? 'Store')

  if (store.isPending) return <RowsSkeleton rows={6} label="Loading the store" />
  if (!data) {
    const missing = errorCode(store.error) === 'STORE_NOT_FOUND'
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        <p className="font-medium">
          {missing ? "We couldn't find that store" : "Couldn't load the store."}
        </p>
        {missing ? null : <LoadError onRetry={() => store.refetch()} retrying={store.isFetching} />}
      </div>
    )
  }
  const live = data.lines.filter((line) => !line.archived)
  const shows = data.value !== null
  return (
    <div className="flex flex-col gap-5">
      <BackLink />
      <PageHeader
        title={data.name}
        description={`${data.hotelName} · ${STORE_KIND_LABELS[data.kind]}${data.archived ? ' · Archived' : ''}`}
        actions={
          <>
            {data.canSetUp && !data.archived ? (
              <Button
                size="lg"
                className="max-lg:h-11"
                disabled={!online}
                onClick={() => setOpen({ kind: 'add' })}
              >
                <Plus className="size-4" aria-hidden="true" />
                Add item
              </Button>
            ) : null}
            {data.canCount && !data.archived && live.length > 0 ? (
              <Button
                variant="primary"
                size="lg"
                className="max-lg:h-11"
                disabled={!online}
                onClick={() =>
                  void navigate({ to: '/stores/$storeId/count', params: { storeId: data.id } })
                }
              >
                <ClipboardList className="size-4" aria-hidden="true" />
                Count
              </Button>
            ) : null}
          </>
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Showing the store as last loaded; counts need a connection.
        </p>
      ) : null}
      {shows ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <StatTile
            icon={Package}
            tone="violet"
            label="Value"
            value={naira(data.value ?? '0.00')}
            context="At average cost"
          />
          <StatTile
            icon={TriangleAlert}
            tone={data.belowReorder ? 'amber' : 'slate'}
            label="Below reorder level"
            value={String(data.belowReorder ?? 0)}
            context={
              data.belowReorder ? belowReorderWords(data.belowReorder) : 'Nothing to reorder'
            }
          />
          <StatTile
            icon={ClipboardList}
            tone="blue"
            label="Last count"
            value={data.counts[0] ? shortDate(data.counts[0].businessDate) : 'Not yet'}
            context={data.counts[0] ? countBadge(data.counts[0].status).label : 'Count to check it'}
          />
        </div>
      ) : null}
      {data.lines.length === 0 ? (
        <EmptyState
          icon={Package}
          tone="brand"
          action={
            data.canSetUp ? (
              <Button variant="primary" disabled={!online} onClick={() => setOpen({ kind: 'add' })}>
                Add item
              </Button>
            ) : undefined
          }
        >
          Add items to this store.
        </EmptyState>
      ) : (
        <Card className="overflow-hidden">
          <h2 className="border-b border-border px-5 py-3 font-semibold">Items</h2>
          <ul className="divide-y divide-border">
            {data.lines.map((line) => (
              <LineRow
                key={line.storeItemId}
                line={line}
                canSetUp={data.canSetUp && !data.archived && online}
                orderFrom={me.can('purchase_order.raise') && !data.archived ? data.id : undefined}
                onLevels={() => setOpen({ kind: 'levels', line })}
                onOpening={() => setOpen({ kind: 'opening', line })}
              />
            ))}
          </ul>
        </Card>
      )}
      {data.counts.length > 0 ? (
        <Card className="overflow-hidden">
          <h2 className="border-b border-border px-5 py-3 font-semibold">Counts</h2>
          <ul className="divide-y divide-border">
            {data.counts.map((count) => (
              <CountRow key={count.id} storeId={data.id} count={count} />
            ))}
          </ul>
        </Card>
      ) : null}
      {open ? (
        <Suspense fallback={null}>
          {open.kind === 'add' ? (
            <AddItemDialog
              storeId={data.id}
              storeName={data.name}
              held={data.lines.filter((line) => !line.archived).map((line) => line.itemId)}
              onClose={() => setOpen(undefined)}
            />
          ) : open.kind === 'levels' ? (
            <LevelsDialog line={open.line} onClose={() => setOpen(undefined)} />
          ) : (
            <OpeningDialog line={open.line} live={data.live} onClose={() => setOpen(undefined)} />
          )}
        </Suspense>
      ) : null}
    </div>
  )
}

function BackLink() {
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

function LineRow({
  line,
  canSetUp,
  orderFrom,
  onLevels,
  onOpening,
}: {
  line: StoreLine
  canSetUp: boolean
  // The store to order into, for whoever raises purchase orders.
  orderFrom: string | undefined
  onLevels: () => void
  onOpening: () => void
}) {
  const detail = [
    STOCK_CATEGORY_LABELS[line.category],
    `Par ${formatStockQuantity(line.par, line.issueUnit)}`,
    `Reorder at ${formatStockQuantity(line.reorder, line.issueUnit)}`,
    line.averageCost !== null ? `Average cost ${formatUnitCost(line.averageCost)}` : null,
    line.archived ? 'Archived' : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3">
      <span className="min-w-0 grow">
        <span className="block font-medium">{line.name}</span>
        <span className="block text-sm text-text-2">{detail}</span>
        {line.below ? (
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <StatusBadge tone="amber">Below reorder level</StatusBadge>
            {orderFrom && !line.archived ? (
              <Link
                to="/stores/orders/new"
                search={{ storeId: orderFrom, itemId: line.storeItemId }}
                className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
              >
                <Truck className="size-3.5" aria-hidden="true" />
                {`Order ${line.name.toLowerCase().replace(/ \(.*\)$/, '')}`}
              </Link>
            ) : null}
          </span>
        ) : null}
      </span>
      {canSetUp && !line.archived ? (
        <span className="flex flex-wrap gap-2">
          {line.openingOpen ? (
            <Button variant="ghost" size="sm" className="max-lg:h-11" onClick={onOpening}>
              Opening stock
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" className="max-lg:h-11" onClick={onLevels}>
            Levels
          </Button>
        </span>
      ) : null}
      {line.onHand !== null ? (
        <span className="text-right">
          <span className="num block font-medium whitespace-nowrap">
            {`${formatStockQuantity(line.onHand, line.issueUnit)} on hand`}
          </span>
          <span className="num block text-sm whitespace-nowrap text-text-2">
            {naira(line.value ?? '0.00')}
          </span>
        </span>
      ) : null}
    </li>
  )
}

function CountRow({ storeId, count }: { storeId: string; count: CountSummary }) {
  const badge = countBadge(count.status)
  return (
    <li>
      <Link
        to="/stores/$storeId/count"
        params={{ storeId }}
        search={{ countId: count.id }}
        className="group/row flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-surface-2/60"
      >
        <span className="num w-16 flex-none text-sm text-text-2">
          {shortDate(count.businessDate)}
        </span>
        <span className="min-w-0 grow">
          <span className="block font-medium group-hover/row:text-pri-ink">
            {`${count.counted} ${count.counted === 1 ? 'item' : 'items'} counted by ${count.submittedByName}`}
          </span>
          {count.approverName && count.status !== 'cancelled' ? (
            <span className="block text-sm text-text-2">
              {count.status === 'posted'
                ? `Approved by ${count.approverName}`
                : `Waiting for ${count.approverName}`}
            </span>
          ) : null}
        </span>
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
        {count.total !== null ? (
          <span className="num font-medium whitespace-nowrap">{signedNaira(count.total)}</span>
        ) : null}
      </Link>
    </li>
  )
}
