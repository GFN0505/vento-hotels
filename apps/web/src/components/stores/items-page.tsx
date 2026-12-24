// Stores › Items (spec: stage-5-stores.md, "Items"): the group's items, one list for every hotel,
// with category, units and how many stores hold each; New item, Edit and Archive for whoever sets
// up stores. Search and page live in the URL.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { STOCK_CATEGORY_LABELS, type StockItem } from '@vento/shared'
import { ChevronLeft, Package, Plus } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { SearchBox } from '@/components/payables/search-box'
import { unitsWords } from '@/components/purchase-orders/format'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'

const ItemDialog = lazy(() => import('./store-dialogs').then((m) => ({ default: m.ItemDialog })))
const ArchiveItemDialog = lazy(() =>
  import('./store-dialogs').then((m) => ({ default: m.ArchiveItemDialog })),
)

const PAGE_SIZE = 50
const READERS = ['stock.setup', 'stock.count', 'stock.approve_count', 'ledger.view'] as const

export type ItemsSearch = { q?: string | undefined; page?: number | undefined }

type Props = { search: ItemsSearch; onSearch: (patch: ItemsSearch) => void }

export function ItemsPage({ search, onSearch }: Props) {
  useScopedTitle('Items')
  const me = useMe()
  const online = useOnline()
  const [open, setOpen] = useState<
    { kind: 'new' } | { kind: 'edit' | 'archive'; item: StockItem }
  >()
  const canRead = READERS.some((p) => me.can(p))
  const canSetUp = me.can('stock.setup')
  const page = search.page ?? 1
  const items = useQuery({
    ...orpc.stores.items.queryOptions({
      input: { page, pageSize: PAGE_SIZE, ...(search.q ? { search: search.q } : {}) },
    }),
    enabled: canRead,
    placeholderData: keepPreviousData,
  })
  if (me.isPending) return <RowsSkeleton rows={6} label="Loading items" />
  if (!canRead) {
    return (
      <NoAccess what="items" ask="Only the storekeeper, the F&B manager and the GM see items." />
    )
  }
  return (
    <div className="flex flex-col gap-5">
      <Link
        to="/stores"
        className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Stores
      </Link>
      <PageHeader
        scope="group-wide"
        title="Items"
        description="The group's items. Every hotel's stores use this list."
        actions={
          canSetUp ? (
            <Button
              variant="primary"
              size="lg"
              className="max-lg:h-11"
              disabled={!online}
              onClick={() => setOpen({ kind: 'new' })}
            >
              <Plus className="size-4" aria-hidden="true" />
              New item
            </Button>
          ) : undefined
        }
      />
      <SearchBox
        id="items-search"
        label="Search items"
        placeholder="Search items"
        value={search.q}
        onChange={(q) => onSearch({ q, page: undefined })}
      />
      {items.isPending ? (
        <RowsSkeleton rows={6} label="Loading items" />
      ) : !items.data ? (
        <div className="flex flex-col gap-2">
          <p className="font-medium">Couldn't load the items.</p>
          <LoadError onRetry={() => items.refetch()} retrying={items.isFetching} />
        </div>
      ) : items.data.items.length === 0 ? (
        <EmptyState icon={Package} tone="brand">
          {search.q ? `No items match "${search.q}".` : 'No items yet. Add the first one.'}
        </EmptyState>
      ) : (
        <Card className="overflow-hidden">
          <ul
            className={cn(
              'divide-y divide-border transition-opacity',
              items.isPlaceholderData && 'opacity-60',
            )}
          >
            {items.data.items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3">
                <span className="min-w-0 grow">
                  <span className="block font-medium">{item.name}</span>
                  <span className="block text-sm text-text-2">
                    {[
                      STOCK_CATEGORY_LABELS[item.category],
                      `${unitsWords(item.perPurchase, item.issueUnit)} in a ${item.purchaseUnit}`,
                      `${item.stores} ${item.stores === 1 ? 'store' : 'stores'}`,
                      item.archived ? 'Archived' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                {canSetUp && !item.archived ? (
                  <span className="flex flex-wrap gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="max-lg:h-11"
                      disabled={!online}
                      onClick={() => setOpen({ kind: 'edit', item })}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="max-lg:h-11"
                      disabled={!online}
                      onClick={() => setOpen({ kind: 'archive', item })}
                    >
                      Archive
                    </Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {items.data ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={items.data.total}
          onPage={(next) => onSearch({ page: next > 1 ? next : undefined })}
        />
      ) : null}
      {open ? (
        <Suspense fallback={null}>
          {open.kind === 'new' ? (
            <ItemDialog onClose={() => setOpen(undefined)} />
          ) : open.kind === 'edit' ? (
            <ItemDialog item={open.item} onClose={() => setOpen(undefined)} />
          ) : (
            <ArchiveItemDialog item={open.item} onClose={() => setOpen(undefined)} />
          )}
        </Suspense>
      ) : null}
    </div>
  )
}
