// Finance › Overview (spec: docs/specs/stage-5-finance-home.md): the money at a glance for the
// selected hotel or All hotels, for owners and GMs who aren't accountants. This month so far against
// the same days last month (Sales, Costs, Profit), then Cash and what's Owed, each opening
// the page behind it. Read only and online only: offline, the last loaded figures stay on screen.
import { useQuery } from '@tanstack/react-query'
import { Navigate } from '@tanstack/react-router'
import type { FinanceOverview } from '@vento/shared'
import { AlertTriangle, WifiOff } from 'lucide-react'
import { FinanceTabs, useFinanceTabs } from '@/components/payables/finance-tabs'
import { RowsSkeleton } from '@/components/settings/load-states'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { useMe } from '@/lib/me'
import { keepWithinHotel, scopePropertyId } from '@/lib/scope'
import { useOnline } from '@/offline/connection'
import { comparedLine, periodLine, profitLink } from './model'
import { ResultsCard } from './results'
import { CashBand, OwedBand, type Shown } from './tiles'

export function OverviewPage() {
  useScopedTitle('Finance')
  const me = useMe()
  const tabs = useFinanceTabs()
  // FINANCE_OVERVIEW_READERS, written out so the first page doesn't load @vento/shared's values.
  const canRead = me.can('ledger.view') || me.can('pnl.view')
  if (me.isPending) return <RowsSkeleton rows={6} label="Loading Finance" />
  if (!canRead) {
    // People who only enter bills or spend petty cash land on their first tab, as before.
    const first = tabs[0]
    if (first) return <Navigate to={first.to} replace />
    return <NoAccess what="Finance" ask="Only finance, the owner and your GM can open Finance." />
  }
  return <Overview />
}

function Overview() {
  const me = useMe()
  const online = useOnline()
  const { scope } = useProperty()
  const propertyId = scopePropertyId(scope)
  const query = useQuery({
    ...orpc.finance.overview.queryOptions({ input: { propertyId: propertyId ?? null } }),
    enabled: Boolean(scope),
    placeholderData: keepWithinHotel(propertyId),
  })
  const data = query.data
  const shown = shownOf(data, me.can)

  return (
    <div className="flex flex-col gap-6">
      <FinanceTabs />
      <PageHeader
        title="Finance"
        description={
          data ? (
            <>
              <span className="font-medium text-text">{periodLine(data.period)}</span>
              <span className="text-text-3"> · {comparedLine(data.period)}</span>
            </>
          ) : (
            <span aria-hidden="true" className="inline-block h-4 w-64 rounded-sm bg-surface-2" />
          )
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Showing the figures as last loaded.
        </p>
      ) : null}
      {query.isError && !data ? (
        <Failed onRetry={() => void query.refetch()} retrying={query.isFetching} />
      ) : (
        <div className="flex flex-col gap-6" aria-busy={!data}>
          {shown.pnl ? (
            <section className="flex flex-col gap-2.5">
              <h2 className="text-xs font-semibold tracking-[0.06em] text-text-3 uppercase">
                {data?.period.wholeMonth ? 'Last month' : 'This month'}
              </h2>
              <ResultsCard
                pnl={data?.profitAndLoss ?? undefined}
                period={data?.period}
                link={data && me.can('pnl.view') ? profitLink(data) : null}
                accounting={me.can('ledger.view')}
                canMap={me.can('ledger.setup')}
              />
            </section>
          ) : null}
          <div className="grid gap-6 lg:grid-cols-2">
            <CashBand
              data={data}
              shown={shown}
              allHotels={scope?.kind === 'all'}
              canReconcile={me.can('bank.reconcile')}
            />
            <OwedBand data={data} shown={shown} />
          </div>
        </div>
      )}
    </div>
  )
}

type Can = (permission: Parameters<ReturnType<typeof useMe>['can']>[0]) => boolean

// Which sections show: from the answer once it's here (null = not readable), from the person's
// permissions before, so the skeletons match what arrives.
function shownOf(data: FinanceOverview | undefined, can: Can): Shown & { pnl: boolean } {
  if (data) {
    return {
      pnl: data.profitAndLoss !== null,
      bank: Boolean(data.cash?.bank),
      petty: Boolean(data.cash?.pettyCash),
      owed: data.owedToUs !== null,
      owe: data.weOwe !== null,
    }
  }
  return {
    pnl: true,
    bank: can('ledger.view'),
    petty: can('petty_cash.spend') || can('bill.pay'),
    owed: can('corporate.manage') || can('corporate.credit') || can('city_ledger.receive'),
    owe: can('bill.enter') || can('bill.approve') || can('bill.pay'),
  }
}

function Failed({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-lg border border-border bg-surface px-6 py-12 text-center shadow-card"
    >
      <span className="grid size-11 place-items-center rounded-xl bg-ro-bg text-ro ring-1 ring-border">
        <AlertTriangle className="size-5" aria-hidden="true" strokeWidth={1.8} />
      </span>
      <p className="text-[15px] font-semibold">Couldn't load the figures</p>
      <p className="max-w-sm text-text-2">Check your connection and try again.</p>
      <Button onClick={onRetry} loading={retrying} className="max-lg:h-11">
        Try again
      </Button>
    </div>
  )
}
