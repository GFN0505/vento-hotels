// Finance › Bills (spec: stage-5-suppliers-bills, "User flow" 2–4): what the hotels owe suppliers, at
// the chosen hotel or every hotel the member works at. Due this week and Overdue on top; All,
// Waiting, To pay, Paid and Void; search by supplier or invoice number; a row opens the bill. New
// bill (N) for bill.enter. Needs a connection to change anything.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type BillList, type BillRow, billDueWords } from '@vento/shared'
import {
  CalendarClock,
  ChevronRight,
  PackageCheck,
  Plus,
  ReceiptText,
  SearchX,
  Siren,
  WifiOff,
} from 'lucide-react'
import { lazy, Suspense, useEffect } from 'react'
import { typing } from '@/components/corporate/permissions'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { Segmented } from '@/components/ui/segmented'
import { StatTile } from '@/components/ui/stat-tile'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { scopePropertyId } from '@/lib/scope'
import { useOnline } from '@/offline/connection'
import { FinanceTabs } from './finance-tabs'
import { billBadge, countLine, naira, shortDate } from './format'
import type { BillsSearch, BillsView, OnSearch } from './search'
import { SearchBox } from './search-box'

const BillSheet = lazy(() => import('./bill-sheet').then((m) => ({ default: m.BillSheet })))
const ReceiptBillSheet = lazy(() =>
  import('./receipt-bill-sheet').then((m) => ({ default: m.ReceiptBillSheet })),
)

const PAGE_SIZE = 50
const VIEWS: readonly { value: BillsView; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'waiting', label: 'Waiting' },
  { value: 'to_pay', label: 'To pay' },
  { value: 'paid', label: 'Paid' },
  { value: 'void', label: 'Void' },
]

type Props = { search: BillsSearch; onSearch: OnSearch<BillsSearch> }

export function BillsPage({ search, onSearch }: Props) {
  useScopedTitle('Bills')
  const me = useMe()
  const online = useOnline()
  const { scope } = useProperty()
  const canRead = me.can('bill.enter') || me.can('bill.approve') || me.can('bill.pay')
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.bills.list.queryOptions({
      input: {
        propertyId: scopePropertyId(scope),
        view: search.view ?? 'all',
        overdue: search.overdue,
        q: search.q,
        page,
        pageSize: PAGE_SIZE,
      },
    }),
    enabled: canRead && Boolean(scope),
    placeholderData: keepPreviousData,
  })
  const canEnter = list.data?.can.enter ?? me.can('bill.enter')
  const openNew = () => onSearch({ sheet: 'new' }, { push: true })

  useEffect(() => {
    if (!canEnter || !online) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return
      if (typing(event.target) || search.sheet || document.querySelector('dialog[open]')) return
      event.preventDefault()
      onSearch({ sheet: 'new' }, { push: true })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canEnter, online, search.sheet, onSearch])

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading bills" />
  if (!canRead) {
    return (
      <NoAccess
        what="bills"
        ask="Only finance, GMs and the storekeeper can see bills. Ask finance."
      />
    )
  }
  const data = list.data
  const filtered = Boolean(search.q || search.view || search.overdue)
  const allHotels = scope?.kind === 'all'

  return (
    <div className="flex flex-col gap-5">
      <FinanceTabs />
      <PageHeader
        title="Bills"
        description="Supplier bills, approved within each person's limit, and what's been paid."
        actions={
          canEnter ? (
            <>
              <Button
                size="lg"
                className="max-lg:h-11"
                disabled={!online}
                title={
                  online ? 'Bill goods received on a purchase order' : 'Changes need a connection.'
                }
                onClick={() => onSearch({ sheet: 'receipt' }, { push: true })}
              >
                <PackageCheck className="size-4" aria-hidden="true" />
                Against a receipt
              </Button>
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
                New bill
                <kbd className="ml-1 hidden rounded-[4px] bg-white/20 px-1.5 text-xs lg:inline">
                  N
                </kbd>
              </Button>
            </>
          ) : undefined
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Showing bills as last loaded; changes need a connection.
        </p>
      ) : null}
      <Tiles data={data} />
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="Show"
              hideLabel
              value={search.view ?? 'all'}
              options={VIEWS}
              onChange={(next) =>
                onSearch({ view: next === 'all' ? undefined : next, page: undefined })
              }
            />
            {search.overdue ? (
              <Button
                size="sm"
                className="max-lg:h-11"
                aria-pressed="true"
                onClick={() => onSearch({ overdue: undefined, page: undefined })}
              >
                Overdue only ×
              </Button>
            ) : null}
          </div>
          <SearchBox
            id="bills-search"
            label="Search bills by supplier or invoice number"
            placeholder="Supplier or invoice number"
            value={search.q}
            onChange={(q) => onSearch({ q, page: undefined })}
          />
        </div>
        {list.isPending ? (
          <RowsSkeleton rows={6} label="Loading bills" />
        ) : !data ? (
          <div className="flex flex-col gap-2 p-4">
            <p className="font-medium">Couldn't load bills.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={SearchX}
              className="m-4 border-dashed shadow-none"
              action={
                <Button
                  className="max-lg:h-11"
                  onClick={() =>
                    onSearch({ q: undefined, view: undefined, overdue: undefined, page: undefined })
                  }
                >
                  Clear filters
                </Button>
              }
            >
              {search.q ? `No bills match “${search.q}”.` : 'No bills here.'}
            </EmptyState>
          ) : (
            <EmptyState
              icon={ReceiptText}
              tone="brand"
              className="m-4 border-dashed shadow-none"
              action={
                canEnter && online ? (
                  <Button variant="primary" className="max-lg:h-11" onClick={openNew}>
                    <Plus className="size-4" aria-hidden="true" />
                    New bill
                  </Button>
                ) : undefined
              }
            >
              No bills yet. Enter a supplier's invoice when it comes in.
            </EmptyState>
          )
        ) : (
          <ScrollRegion label="Bills" className="md:overflow-x-auto">
            <BillsTable
              rows={data.items}
              today={data.today}
              showHotel={allHotels}
              dimmed={list.isPlaceholderData}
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
      {search.sheet && canEnter ? (
        <Suspense fallback={null}>
          {search.sheet === 'receipt' ? (
            <ReceiptBillSheet onClose={() => onSearch({ sheet: undefined })} />
          ) : (
            <BillSheet onClose={() => onSearch({ sheet: undefined })} />
          )}
        </Suspense>
      ) : null}
    </div>
  )
}

function Tiles({ data }: { data: BillList | undefined }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <StatTile
        icon={CalendarClock}
        tone="blue"
        label="Due this week"
        value={data ? naira(data.dueThisWeek.amount) : undefined}
        context={data ? countLine(data.dueThisWeek) : undefined}
      />
      <StatTile
        icon={Siren}
        tone={data && data.overdue.count > 0 ? 'amber' : 'slate'}
        label="Overdue"
        value={data ? naira(data.overdue.amount) : undefined}
        context={data ? countLine(data.overdue) : undefined}
        {...(data && data.overdue.count > 0
          ? { to: '/finance/bills', search: { overdue: 'true' } }
          : {})}
      />
    </div>
  )
}

function BillsTable({
  rows,
  today,
  showHotel,
  dimmed,
}: {
  rows: readonly BillRow[]
  today: string
  showHotel: boolean
  dimmed: boolean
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
            Bill date
          </th>
          <th scope="col" className={TH}>
            Due
          </th>
          <th scope="col" className={TH}>
            Status
          </th>
          <th scope="col" className={cn(TH, 'text-right')}>
            Total
          </th>
          <th scope="col" className={cn(TH, 'pr-5 text-right')}>
            Still to pay
          </th>
        </tr>
      </thead>
      <tbody className="max-md:block max-md:divide-y max-md:divide-border">
        {rows.map((row) => {
          const badge = billBadge(row)
          const open = row.status === 'approved' || row.status === 'part_paid'
          return (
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
                  to="/finance/bills/$billId"
                  params={{ billId: row.id }}
                  className="flex min-h-11 min-w-0 items-center gap-2 group-hover/row:text-pri-ink md:min-h-0"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{row.supplierName}</span>
                    <span className="num block truncate text-sm text-text-2">
                      {[row.supplierInvoiceNumber, showHotel ? row.hotelName : null]
                        .filter(Boolean)
                        .join(' · ')}
                      {row.opening ? ' · Opening balance' : ''}
                    </span>
                  </span>
                  <ChevronRight
                    className="ml-auto size-4 flex-none text-text-3 md:hidden"
                    aria-hidden="true"
                  />
                </Link>
              </td>
              <td className={cn(TD, 'num text-sm text-text-2')}>{shortDate(row.billDate)}</td>
              <td className={cn(TD, 'text-sm', row.overdue ? 'text-ro' : 'text-text-2')}>
                {open ? billDueWords(row.dueDate, today) : shortDate(row.dueDate)}
              </td>
              <td className={TD}>
                <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
              </td>
              <td className={cn(TD, 'num text-right text-sm whitespace-nowrap')}>
                {naira(row.total)}
              </td>
              <td className={cn(TD, 'num pr-5 text-right text-sm font-medium whitespace-nowrap')}>
                {open ? naira(row.open) : <span className="text-text-3">—</span>}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
