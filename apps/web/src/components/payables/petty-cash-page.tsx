// Finance › Petty cash (spec: stage-5-suppliers-bills, "User flow" 5): one float per hotel. What's in
// the tin, the float, the last count, and every movement (top ups, expenses, bills paid from it,
// counts). New expense and Count cash for petty_cash.spend; Top up and Set up for bill.pay. The count
// is blind: the dialog asks what's in the tin before it shows what was expected.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  LEDGER_DEPARTMENT_LABELS,
  PETTY_CASH_ENTRY_LABELS,
  type PettyCashEntry,
} from '@vento/shared'
import { Coins, HandCoins, Paperclip, Plus, Scale, Wallet, WifiOff } from 'lucide-react'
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
import { Pagination } from '@/components/ui/pagination'
import { StatTile } from '@/components/ui/stat-tile'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { FinanceTabs } from './finance-tabs'
import { naira, shortDate, signedNaira } from './format'
import type { OnSearch, PettyCashSearch } from './search'

const PettyDialogs = lazy(() =>
  import('./petty-cash-dialogs').then((m) => ({ default: m.PettyDialogs })),
)
const SetUpPettyCash = lazy(() =>
  import('./petty-cash-dialogs').then((m) => ({ default: m.SetUpPettyCash })),
)

const PAGE_SIZE = 25

type Props = { search: PettyCashSearch; onSearch: OnSearch<PettyCashSearch> }

export function PettyCashPage({ search, onSearch }: Props) {
  useScopedTitle('Petty cash')
  const me = useMe()
  const online = useOnline()
  const { scope } = useProperty()
  const canRead = me.can('petty_cash.spend') || me.can('bill.pay')
  const propertyId = scope?.kind === 'hotel' ? scope.hotel.id : undefined
  const view = useQuery({
    ...orpc.pettyCash.get.queryOptions({ input: { propertyId: propertyId ?? '' } }),
    enabled: canRead && Boolean(propertyId),
  })
  const page = search.page ?? 1
  const entries = useQuery({
    ...orpc.pettyCash.entries.queryOptions({
      input: { propertyId: propertyId ?? '', page, pageSize: PAGE_SIZE },
    }),
    enabled: canRead && Boolean(propertyId && view.data?.pettyCash),
    placeholderData: keepPreviousData,
  })

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading petty cash" />
  if (!canRead) {
    return (
      <NoAccess what="petty cash" ask="Only GMs and finance can see petty cash. Ask finance." />
    )
  }
  if (scope?.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <FinanceTabs />
        <PageHeader scope="pick" title="Petty cash" />
        <PickHotel title="Each hotel keeps its own petty cash. Pick a hotel." />
      </div>
    )
  }
  const data = view.data
  const petty = data?.pettyCash
  const can = data?.can
  const open = (dialog: PettyCashSearch['dialog']) => onSearch({ dialog }, { push: true })

  return (
    <div className="flex flex-col gap-5">
      <FinanceTabs />
      <PageHeader
        title="Petty cash"
        description={
          petty
            ? `${petty.companyName} · ${petty.accountLabel}`
            : 'Cash kept at the hotel for small buys.'
        }
        actions={
          petty ? (
            <>
              {can?.topUp ? (
                <Button
                  size="lg"
                  className="max-lg:h-11"
                  disabled={!online}
                  onClick={() => open('top_up')}
                >
                  <HandCoins className="size-4" aria-hidden="true" />
                  Top up
                </Button>
              ) : null}
              {can?.spend ? (
                <Button
                  size="lg"
                  className="max-lg:h-11"
                  disabled={!online}
                  onClick={() => open('count')}
                >
                  <Scale className="size-4" aria-hidden="true" />
                  Count cash
                </Button>
              ) : null}
              {can?.spend ? (
                <Button
                  variant="primary"
                  size="lg"
                  className="max-lg:h-11"
                  disabled={!online}
                  onClick={() => open('expense')}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  New expense
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Showing petty cash as last loaded; changes need a connection.
        </p>
      ) : null}
      {view.isPending ? (
        <RowsSkeleton rows={4} label="Loading petty cash" />
      ) : !data ? (
        <div className="flex flex-col gap-2">
          <p className="font-medium">Couldn't load petty cash.</p>
          <LoadError onRetry={() => view.refetch()} retrying={view.isFetching} />
        </div>
      ) : !petty ? (
        can?.setUp && propertyId ? (
          <Suspense fallback={<RowsSkeleton rows={3} label="Loading" />}>
            <SetUpPettyCash propertyId={propertyId} />
          </Suspense>
        ) : (
          <EmptyState icon={Wallet} tone="brand">
            Petty cash isn't set up for this hotel yet. Ask finance to set it up.
          </EmptyState>
        )
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatTile
              icon={Wallet}
              tone="emerald"
              label="In the tin"
              value={naira(petty.balance)}
              context={
                petty.toFloat !== '0.00'
                  ? `${naira(petty.toFloat)} below the float`
                  : 'At the float'
              }
            />
            <StatTile icon={Coins} tone="violet" label="Float" value={naira(petty.float)} />
            <StatTile
              icon={Scale}
              tone={petty.lastCount && petty.lastCount.difference !== '0.00' ? 'amber' : 'slate'}
              label="Last count"
              value={petty.lastCount ? shortDate(petty.lastCount.on) : 'Not yet'}
              context={
                petty.lastCount
                  ? `${petty.lastCount.byName} · ${petty.lastCount.difference === '0.00' ? 'No difference' : signedNaira(petty.lastCount.difference)}`
                  : 'Count the tin to check it'
              }
            />
          </div>
          <Card className="overflow-hidden">
            <h2 className="border-b border-border px-5 py-3 font-semibold">Movements</h2>
            {entries.isPending ? (
              <RowsSkeleton rows={4} label="Loading movements" />
            ) : !entries.data ? (
              <div className="flex flex-col gap-2 p-4">
                <p className="font-medium">Couldn't load the movements.</p>
                <LoadError onRetry={() => entries.refetch()} retrying={entries.isFetching} />
              </div>
            ) : entries.data.items.length === 0 ? (
              <p className="px-5 py-6 text-text-2">Nothing in or out yet. Top up to start.</p>
            ) : (
              <ul
                className={cn(
                  'divide-y divide-border transition-opacity',
                  entries.isPlaceholderData && 'opacity-60',
                )}
              >
                {entries.data.items.map((entry) => (
                  <EntryRow key={entry.id} entry={entry} />
                ))}
              </ul>
            )}
          </Card>
          {entries.data ? (
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={entries.data.total}
              onPage={(next) => onSearch({ page: next }, { push: true })}
            />
          ) : null}
        </>
      )}
      {petty && propertyId && search.dialog ? (
        <Suspense fallback={null}>
          <PettyDialogs
            dialog={search.dialog}
            propertyId={propertyId}
            pettyCash={petty}
            onClose={() => onSearch({ dialog: undefined })}
          />
        </Suspense>
      ) : null}
    </div>
  )
}

function EntryRow({ entry }: { entry: PettyCashEntry }) {
  const [opening, setOpening] = useState(false)
  const [problem, setProblem] = useState<string>()
  const what =
    entry.kind === 'count'
      ? `Counted ${naira(entry.counted ?? '0.00')} · Expected ${naira(entry.expected ?? '0.00')}`
      : (entry.description ?? PETTY_CASH_ENTRY_LABELS[entry.kind])
  const detail = [
    PETTY_CASH_ENTRY_LABELS[entry.kind],
    entry.accountLabel,
    entry.department ? LEDGER_DEPARTMENT_LABELS[entry.department] : null,
    entry.supplierName,
    entry.reference ? `Ref ${entry.reference}` : null,
    entry.byName,
  ]
    .filter(Boolean)
    .join(' · ')
  const openReceipt = async () => {
    setOpening(true)
    setProblem(undefined)
    try {
      const link = await api.pettyCash.receipt({ entryId: entry.id })
      window.open(link.url, '_blank', 'noopener')
    } catch (error) {
      setProblem(problemMessage(error))
    } finally {
      setOpening(false)
    }
  }
  const negative = entry.amount.startsWith('-')
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3">
      <span className="num w-16 flex-none text-sm text-text-2">{shortDate(entry.date)}</span>
      <span className="min-w-0 grow">
        <span className="block font-medium">{what}</span>
        <span className="block text-sm text-text-2">{detail}</span>
        {problem ? <span className="block text-sm text-ro">{problem}</span> : null}
      </span>
      {entry.hasReceipt ? (
        <Button
          variant="ghost"
          size="sm"
          className="max-lg:h-11"
          loading={opening}
          onClick={openReceipt}
        >
          <Paperclip className="size-4" aria-hidden="true" />
          Receipt
        </Button>
      ) : null}
      <span
        className={cn(
          'num font-medium whitespace-nowrap',
          negative ? 'text-text' : entry.amount === '0.00' ? 'text-text-3' : 'text-em',
        )}
      >
        {signedNaira(entry.amount)}
      </span>
    </li>
  )
}
