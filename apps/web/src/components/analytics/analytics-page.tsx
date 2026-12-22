// Analytics (spec: docs/specs/stage-6-analytics.md): occupancy, ADR, RevPAR, TRevPAR and revenue for
// the hotel the switch picks, or All hotels summed with a row per hotel, against a previous period
// or last year, from closed days only. Two requests: the period's figures (tiles, trend, hotels,
// departments, channels) and on the books (from tonight, whatever the period). Read only and online
// only: offline, the last loaded figures stay with the time they were loaded.
import { useQuery } from '@tanstack/react-query'
import type { AnalyticsCompare, AnalyticsPeriod } from '@vento/shared'
import { RowsSkeleton } from '@/components/settings/load-states'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { useMe } from '@/lib/me'
import { keepWithinHotel, scopeName, scopePropertyId } from '@/lib/scope'
import { useOnline } from '@/offline/connection'
import { Breakdowns } from './breakdowns'
import { Controls } from './controls'
import { HeaderLines, NoFigures, Offline } from './header'
import { HotelsSection } from './hotels'
import { KpiTiles } from './kpi-tiles'
import { effectiveCompare } from './model'
import { OnTheBooks } from './on-the-books'
import { SectionError } from './states'
import { TrendSection } from './trend'
import './analytics.css'

export type AnalyticsSearch = {
  period?: AnalyticsPeriod | undefined
  compare?: AnalyticsCompare | undefined
  chart?: 'revpar' | undefined
}

type Props = { search: AnalyticsSearch; onSearch: (next: AnalyticsSearch) => void }

export function AnalyticsPage(props: Props) {
  useScopedTitle('Analytics')
  const me = useMe()
  if (me.isPending) return <RowsSkeleton rows={6} label="Loading Analytics" />
  if (!me.can('analytics.view')) {
    return (
      <NoAccess
        what="Analytics"
        ask="The owner, GM, revenue manager and finance see Analytics. Ask an owner if you need it."
      />
    )
  }
  return <Overview {...props} />
}

function Overview({ search, onSearch }: Props) {
  const me = useMe()
  const online = useOnline()
  const { scope } = useProperty()
  const propertyId = scopePropertyId(scope)
  const period = search.period ?? 'this_month'
  const compare = effectiveCompare(period, search.compare ?? 'previous_period')
  const query = useQuery({
    ...orpc.analytics.overview.queryOptions({
      input: { propertyId: propertyId ?? null, period, compare },
    }),
    enabled: Boolean(scope),
    placeholderData: keepWithinHotel(propertyId),
  })
  const data = query.data
  const failed = query.isError && !data
  const empty = data?.hasFigures === false
  // Another period loading over the last one: dimmed, never blanked.
  const busy = query.isPlaceholderData && query.isFetching

  return (
    <div className="an-page">
      <PageHeader
        title="Analytics"
        description={
          failed ? undefined : (
            <HeaderLines data={data} where={scope ? scopeName(scope) : undefined} />
          )
        }
      />
      {!online ? <Offline at={query.dataUpdatedAt} /> : null}
      {empty ? null : (
        <Controls
          period={period}
          compare={compare}
          disabled={!online}
          onPeriod={(next) =>
            onSearch({ ...search, period: next === 'this_month' ? undefined : next })
          }
          onCompare={(next) =>
            onSearch({ ...search, compare: next === 'previous_period' ? undefined : next })
          }
        />
      )}
      {failed ? (
        <SectionError
          what="the figures"
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : empty ? (
        <NoFigures canRunAudit={me.can('night_audit.run')} />
      ) : (
        <div className="an-sections" aria-busy={!data || busy} data-busy={busy || undefined}>
          <KpiTiles data={data} />
          <TrendSection
            data={data}
            metric={search.chart ?? 'occupancy'}
            onMetric={(next) =>
              onSearch({ ...search, chart: next === 'occupancy' ? undefined : next })
            }
          />
          {scope?.kind === 'all' && data?.hotels !== null ? <HotelsSection data={data} /> : null}
          <Breakdowns data={data} />
        </div>
      )}
      {empty || !scope ? null : <OnTheBooks propertyId={propertyId ?? null} />}
    </div>
  )
}
