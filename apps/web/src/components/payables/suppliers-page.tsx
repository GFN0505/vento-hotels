// Finance › Suppliers (spec: stage-5-suppliers-bills, "User flow" 1): the group's suppliers, the same
// whichever hotel is chosen, with what is still owed to each on approved bills at the reader's
// hotels. Active and Archived, search and page live in the URL; New supplier (N) for
// supplier.manage; a row opens its edit sheet. Needs a connection to change anything.

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { formatPhone, type Supplier, WHT_CATEGORY_LABELS } from '@vento/shared'
import { Plus, SearchX, Truck } from 'lucide-react'
import { lazy, Suspense, useEffect } from 'react'
import { typing } from '@/components/corporate/permissions'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { MaskedValue, useReveal } from '@/components/ui/masked-value'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { Segmented } from '@/components/ui/segmented'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { FinanceTabs } from './finance-tabs'
import { naira } from './format'
import type { OnSearch, SuppliersSearch } from './search'
import { SearchBox } from './search-box'

const SupplierSheet = lazy(() =>
  import('./supplier-sheet').then((m) => ({ default: m.SupplierSheet })),
)

const PAGE_SIZE = 50

type Props = { search: SuppliersSearch; onSearch: OnSearch<SuppliersSearch> }

export function SuppliersPage({ search, onSearch }: Props) {
  useScopedTitle('Suppliers', { groupWide: true })
  const me = useMe()
  const online = useOnline()
  // The app's one offline banner says what this page can't do offline (D28).
  useOfflineNote('Changes need a connection.')
  const canRead = me.can('supplier.manage') || me.can('bill.enter') || me.can('bill.pay')
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.suppliers.list.queryOptions({
      input: { segment: search.segment ?? 'active', q: search.q, page, pageSize: PAGE_SIZE },
    }),
    enabled: canRead,
    placeholderData: keepPreviousData,
  })
  const canManage = list.data?.can.manage ?? me.can('supplier.manage')
  const sheetId = search.sheet && search.sheet !== 'new' ? search.sheet : undefined
  const inList = list.data?.items.find((s) => s.id === sheetId)
  // A link to a supplier on another page of the list loads it on its own.
  const one = useQuery({
    ...orpc.suppliers.get.queryOptions({ input: { supplierId: sheetId ?? '' } }),
    enabled: canRead && Boolean(sheetId) && Boolean(list.data) && !inList,
  })
  const editing = sheetId ? (inList ?? one.data) : undefined
  const openNew = () => onSearch({ sheet: 'new' }, { push: true })

  useEffect(() => {
    if (!canManage || !online) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return
      if (typing(event.target) || search.sheet || document.querySelector('dialog[open]')) return
      event.preventDefault()
      onSearch({ sheet: 'new' }, { push: true })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canManage, online, search.sheet, onSearch])

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading suppliers" />
  if (!canRead) {
    return (
      <NoAccess
        what="suppliers"
        ask="Only finance, GMs and the storekeeper can see suppliers. Ask finance."
      />
    )
  }
  const data = list.data
  const filtered = Boolean(search.q) || Boolean(search.segment)

  return (
    <div className="flex flex-col gap-5">
      <FinanceTabs />
      <PageHeader
        scope="group-wide"
        title="Suppliers"
        description={
          data
            ? `${data.total.toLocaleString('en-GB')} ${data.total === 1 ? 'supplier' : 'suppliers'} across the group`
            : undefined
        }
        actions={
          canManage ? (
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
              New supplier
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
            value={search.segment ?? 'active'}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'archived', label: 'Archived' },
            ]}
            onChange={(next) =>
              onSearch({ segment: next === 'archived' ? 'archived' : undefined, page: undefined })
            }
          />
          <SearchBox
            id="suppliers-search"
            label="Search suppliers by name or TIN"
            placeholder="Search by name or TIN"
            value={search.q}
            onChange={(q) => onSearch({ q, page: undefined })}
          />
        </div>
        {list.isPending ? (
          <RowsSkeleton rows={6} label="Loading suppliers" />
        ) : !data ? (
          <div className="flex flex-col gap-2 p-4">
            <p className="font-medium">Couldn't load suppliers.</p>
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
              {search.q ? `No suppliers match “${search.q}”.` : 'No archived suppliers.'}
            </EmptyState>
          ) : (
            <EmptyState
              icon={Truck}
              tone="brand"
              className="m-4 border-dashed shadow-none"
              action={
                canManage && online ? (
                  <Button variant="primary" className="max-lg:h-11" onClick={openNew}>
                    <Plus className="size-4" aria-hidden="true" />
                    New supplier
                  </Button>
                ) : undefined
              }
            >
              No suppliers yet. Add the people you buy fish, diesel and services from.
            </EmptyState>
          )
        ) : (
          <ScrollRegion label="Suppliers" className="md:overflow-x-auto">
            <SuppliersTable
              rows={data.items}
              dimmed={list.isPlaceholderData}
              showBank={data.can.showBank}
              onOpen={canManage ? (id) => onSearch({ sheet: id }, { push: true }) : undefined}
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
      {canManage && (search.sheet === 'new' || editing) ? (
        <Suspense fallback={null}>
          <SupplierSheet
            key={editing?.id ?? 'new'}
            {...(editing ? { supplier: editing } : {})}
            onClose={() => onSearch({ sheet: undefined })}
          />
        </Suspense>
      ) : null}
    </div>
  )
}

function SuppliersTable({
  rows,
  dimmed,
  showBank,
  onOpen,
}: {
  rows: readonly Supplier[]
  dimmed: boolean
  showBank: boolean
  onOpen: ((id: string) => void) | undefined
}) {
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
            Supplier
          </th>
          <th scope="col" className={TH}>
            Contact
          </th>
          <th scope="col" className={TH}>
            WHT
          </th>
          <th scope="col" className={TH}>
            Bank
          </th>
          <th scope="col" className={cn(TH, 'pr-5 text-right')}>
            Owed
          </th>
        </tr>
      </thead>
      <tbody className="max-md:block max-md:divide-y max-md:divide-border">
        {rows.map((row) => (
          <tr
            key={row.id}
            className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-1 max-md:px-4 max-md:py-3 md:[&>td]:border-b md:[&>td]:border-border md:last:[&>td]:border-0"
          >
            <td className={cn(TD, 'pl-5 max-md:basis-full')}>
              <span className="flex min-h-11 min-w-0 flex-wrap items-center gap-2 md:min-h-0">
                {onOpen ? (
                  <button
                    type="button"
                    onClick={() => onOpen(row.id)}
                    className="truncate text-left font-medium hover:text-pri-ink hover:underline"
                  >
                    {row.name}
                  </button>
                ) : (
                  <span className="truncate font-medium">{row.name}</span>
                )}
                {row.archived ? <StatusBadge tone="slate">Archived</StatusBadge> : null}
                {row.tin ? null : <StatusBadge tone="amber">No TIN</StatusBadge>}
              </span>
            </td>
            <td className={cn(TD, 'text-sm text-text-2 max-md:basis-full')}>
              <SupplierContact supplier={row} />
            </td>
            <td className={cn(TD, 'text-sm text-text-2')}>
              {WHT_CATEGORY_LABELS[row.whtCategory]}
            </td>
            <td className={cn(TD, 'num text-sm text-text-2')}>
              <SupplierBank supplier={row} canShow={showBank} />
            </td>
            <td className={cn(TD, 'num pr-5 text-right text-sm whitespace-nowrap')}>
              {row.openBills > 0 ? (
                <>
                  <span className="font-medium">{naira(row.owed)}</span>
                  <span className="block text-xs text-text-3">
                    {row.openBills} open {row.openBills === 1 ? 'bill' : 'bills'}
                  </span>
                </>
              ) : (
                <span className="text-text-3">Nothing owed</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// The contact's phone is masked (privacy gaps); Show asks the API for it, checked and audited.
function SupplierContact({ supplier }: { supplier: Supplier }) {
  const phone = useReveal(
    () => api.suppliers.reveal({ supplierId: supplier.id, which: 'phone' }),
    supplier.version,
  )
  if (!supplier.contactName && !supplier.maskedPhone) return <>—</>
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      {supplier.contactName ? <span>{supplier.contactName}</span> : null}
      {supplier.contactName && supplier.maskedPhone ? <span aria-hidden="true">·</span> : null}
      {supplier.maskedPhone ? (
        <MaskedValue
          masked={supplier.maskedPhone}
          shown={phone.value ? formatPhone(phone.value.value) : undefined}
          canShow
          pending={phone.pending}
          onShow={phone.show}
          label={`Show ${supplier.name}'s phone`}
        />
      ) : null}
    </span>
  )
}

// The account number shows its last 4; finance and whoever pays bills can Show it (privacy gaps).
function SupplierBank({ supplier, canShow }: { supplier: Supplier; canShow: boolean }) {
  const account = useReveal(
    () => api.suppliers.reveal({ supplierId: supplier.id, which: 'account' }),
    supplier.version,
  )
  if (!supplier.bankName) return <>—</>
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <span>{supplier.bankName}</span>
      {supplier.accountLast4 ? (
        <MaskedValue
          masked={`••••${supplier.accountLast4}`}
          shown={account.value?.value}
          canShow={canShow}
          pending={account.pending}
          onShow={account.show}
          label={`Show ${supplier.name}'s account number`}
        />
      ) : null}
    </span>
  )
}
