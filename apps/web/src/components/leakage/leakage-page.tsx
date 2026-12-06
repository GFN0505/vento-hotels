// Leakage (design #20; spec: docs/specs/stage-1-owner-report.md): the owner's daily report on
// screen. A hotel page: with All hotels it asks for one. The numbers come first, then the
// exceptions grouped by type. The date moves through the hotel's closed business dates.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { addDays, type OwnerReport } from '@vento/shared'
import { CalendarClock, ChevronLeft, ChevronRight, RotateCw, WifiOff } from 'lucide-react'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { offlineSince, useOnline } from '@/offline/connection'
import { clock, longDate, noReportOf, plural, subtitleOf } from './model'
import { OpenDiscrepancies } from './open-discrepancies'
import { ReportBody, ReportSkeleton } from './report-body'

// A hotel no longer within reach, or the permission taken away: say so, not "try again".
const isAccessProblem = (error: unknown) =>
  ['PROPERTY_NOT_FOUND', 'FORBIDDEN', 'NOT_FOUND'].includes(errorCode(error) ?? '')

type Props = { date: string | undefined; onDate: (date: string | undefined) => void }

export function LeakagePage({ date, onDate }: Props) {
  useScopedTitle('Leakage')
  const me = useMe()
  const { scope } = useProperty()
  if (me.isPending || !scope) return <ReportSkeleton />
  if (!me.can('leakage.view')) {
    return <NoAccess what="the owner's daily report" ask="Ask the owner if you need it." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Leakage" scope="pick" />
        <PickHotel title="The owner's daily report is per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelReport key={scope.hotel.id} propertyId={scope.hotel.id} date={date} onDate={onDate} />
  )
}

function HotelReport({ propertyId, date, onDate }: Props & { propertyId: string }) {
  const online = useOnline()
  const query = useQuery({
    ...orpc.ownerReport.get.queryOptions({ input: { propertyId, date } }),
    placeholderData: keepPreviousData,
  })
  const report = query.data
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Leakage"
        badge={
          report?.state === 'closed' ? (
            <StatusBadge tone={report.exceptions === 0 ? 'emerald' : 'slate'}>
              {report.exceptions === 0 ? 'No exceptions' : plural(report.exceptions, 'exception')}
            </StatusBadge>
          ) : null
        }
        description={report ? subtitleOf(report) : "Owner's daily report"}
        actions={
          report?.date ? <DateStepper report={report} requested={date} onDate={onDate} /> : null
        }
      />
      {/* Brick 8: open room discrepancies on top, whatever the day shown. */}
      <OpenDiscrepancies
        propertyId={propertyId}
        timeZone={report?.hotel.timeZone ?? 'Africa/Lagos'}
      />
      {!online && report ? (
        <p className="flex items-center gap-2 rounded-md bg-am-bg px-3 py-2 text-sm text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          Offline since{' '}
          {clock(new Date(offlineSince() ?? Date.now()).toISOString(), report.hotel.timeZone)}.
          Showing the report as loaded at{' '}
          {clock(new Date(query.dataUpdatedAt).toISOString(), report.hotel.timeZone)}.
        </p>
      ) : null}
      {online && query.isError && report ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-surface-2 px-3 py-2 text-sm text-text-2">
          Couldn't refresh. Showing the report as loaded at{' '}
          {clock(new Date(query.dataUpdatedAt).toISOString(), report.hotel.timeZone)}.
          <Button size="sm" className="max-lg:h-11" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </p>
      ) : null}
      {query.isError && !report ? (
        <EmptyState
          icon={RotateCw}
          action={
            <Button className="max-lg:h-11" onClick={() => void query.refetch()}>
              Try again
            </Button>
          }
        >
          {!online || isAccessProblem(query.error)
            ? problemMessage(query.error)
            : "Couldn't build the report. Nothing changed. Try again."}
        </EmptyState>
      ) : !report ? (
        <ReportSkeleton bare />
      ) : report.state !== 'closed' ? (
        <EmptyState
          icon={CalendarClock}
          tone="brand"
          action={
            report.lastClosed && report.lastClosed !== report.date ? (
              <Button
                className="max-lg:h-11"
                onClick={() => onDate(report.lastClosed ?? undefined)}
              >
                See {longDate(report.lastClosed)}
              </Button>
            ) : null
          }
        >
          {noReportOf(report)}
        </EmptyState>
      ) : (
        // While another day loads, the one on screen dims and says so.
        <div
          aria-busy={query.isPlaceholderData}
          className={cn(
            'flex flex-col gap-5 transition-opacity',
            query.isPlaceholderData && 'opacity-60',
          )}
        >
          <ReportBody report={report} />
        </div>
      )}
    </div>
  )
}

// Previous and next day around the date, up to the last closed one.
// Steps from the date asked for (the URL), not the one on screen, so quick taps never skip a day.
function DateStepper({
  report,
  requested,
  onDate,
}: {
  report: OwnerReport
  requested: string | undefined
  onDate: Props['onDate']
}) {
  const date = requested ?? report.date ?? report.hotel.businessDate
  const latest = report.lastClosed ?? report.hotel.businessDate
  const go = (next: string) => onDate(next === report.lastClosed ? undefined : next)
  return (
    <div className="flex items-end gap-1.5">
      <Button size="icon" aria-label="Previous day" onClick={() => go(addDays(date, -1))}>
        <ChevronLeft className="size-4" aria-hidden="true" />
      </Button>
      <label className="flex flex-col gap-1 text-sm font-medium text-text-2">
        <span className="sr-only">Business date</span>
        <input
          type="date"
          value={date}
          max={latest}
          onChange={(event) => (event.target.value ? go(event.target.value) : undefined)}
          className="h-11 rounded-sm border border-input bg-surface px-2.5 text-[16px] text-text focus:border-ring focus:ring-3 focus:ring-pri-line focus-visible:outline-none lg:h-8 lg:text-base"
        />
      </label>
      <Button
        size="icon"
        aria-label="Next day"
        disabled={date >= latest}
        onClick={() => go(addDays(date, 1))}
      >
        <ChevronRight className="size-4" aria-hidden="true" />
      </Button>
    </div>
  )
}
