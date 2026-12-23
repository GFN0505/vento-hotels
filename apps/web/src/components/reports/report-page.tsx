// The report viewer (design #35 RepFlash, RepRegister; spec: stage-1-reports.md): one layout for
// every report. Title, hotel and owning company; Excel and Print on the right; the dates (or the
// register's foreign-nationals filter) as a row of controls; one card with the key figures, the
// tables and a footer saying where the figures come from. A hotel page: with All hotels it asks
// for one. Dates live in the URL.

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { addDays, inSentence, REPORTS, type ReportKey, type ReportView } from '@vento/shared'
import { ArrowLeft, Download, Printer, WifiOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { FinanceTabs } from '@/components/payables/finance-tabs'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { useVia } from '@/components/shell/via-back'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { offlineSince, useOnline } from '@/offline/connection'
import { REPORT_ICONS } from './catalogue-page'
import { cellText, coverLabel, downloadCsv, figureWidth, pnlSummary } from './format'
import { LedgerAbout, LedgerFilters } from './ledger-filters'
import { printReport } from './print'
import { RegisterExport } from './register-export'
import { ReportTable } from './report-table'

export type ReportSearch = {
  date?: string | undefined
  from?: string | undefined
  to?: string | undefined
  foreign?: boolean | undefined
  // The P&L for the whole company; account detail's account (Stage 5 brick 2).
  all?: boolean | undefined
  account?: string | undefined
  // The tax return's key (Stage 5 brick 8).
  tax?: string | undefined
}
export type OnReportSearch = (patch: Partial<ReportSearch>) => void

const clock = (at: string | number, timeZone?: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(at))

export function ReportPage({
  report,
  search,
  onSearch,
}: {
  report: ReportKey
  search: ReportSearch
  onSearch: OnReportSearch
}) {
  const label = REPORTS[report].label
  useScopedTitle(label)
  const me = useMe()
  const { scope } = useProperty()
  if (me.isPending || !scope) return <ReportSkeleton />
  if (!REPORTS[report].readers.some(me.can)) {
    return <NoAccess what={`the ${inSentence(label)} report`} ask="Ask your GM." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <BackLink />
        <PageHeader title={label} scope="pick" />
        <PickHotel title="Reports are per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelReport
      key={scope.hotel.id}
      report={report}
      propertyId={scope.hotel.id}
      search={search}
      onSearch={onSearch}
    />
  )
}

// Opened from Finance (its overview or Accounting menu), the report reads as a Finance page: the
// Finance tabs above it, and the shell's "← Finance" (via-back.tsx) instead of "← Reports".
function BackLink() {
  const via = useVia()
  if (via === '/finance') return <FinanceTabs />
  if (via) return null
  return (
    <Link
      to="/reports"
      className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-text-2 hover:text-text max-lg:min-h-11"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      Reports
    </Link>
  )
}

function HotelReport({
  report,
  propertyId,
  search,
  onSearch,
}: {
  report: ReportKey
  propertyId: string
  search: ReportSearch
  onSearch: OnReportSearch
}) {
  const online = useOnline()
  const [exporting, setExporting] = useState<'print' | 'csv'>()
  const query = useQuery({
    ...orpc.reports.get.queryOptions({
      input: {
        propertyId,
        report,
        date: search.date,
        from: search.from,
        to: search.to,
        foreignOnly: report === 'register' ? (search.foreign ?? false) : undefined,
        companyWide: report === 'profit_and_loss' ? (search.all ?? false) : undefined,
        accountId: report === 'account_detail' ? search.account : undefined,
        bankAccountId: report === 'bank_reconciliation' ? search.account : undefined,
        taxReturn: report === 'tax_return' ? search.tax : undefined,
      },
    }),
    placeholderData: keepPreviousData,
  })
  const view = query.data
  const isRegister = report === 'register'
  const print = () => {
    if (!view) return
    if (isRegister) setExporting('print')
    else printReport(view, clock(Date.now(), view.hotel.timeZone))
  }
  const excel = () => {
    if (!view) return
    if (isRegister) setExporting('csv')
    else downloadCsv(view)
  }
  const ready = Boolean(view && !view.empty)
  // ⌘P / Ctrl+P prints the report, not the page around it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'p' && ready) {
        event.preventDefault()
        print()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return (
    <div className="flex flex-col gap-4">
      <BackLink />
      <PageHeader
        title={REPORTS[report].label}
        description={view ? `${view.hotel.name} · ${view.hotel.entityName}` : undefined}
        actions={
          <>
            <Button className="max-lg:h-11" disabled={!ready} onClick={excel}>
              <Download className="size-4" aria-hidden="true" />
              Excel
            </Button>
            <Button className="max-lg:h-11" disabled={!ready} onClick={print}>
              <Printer className="size-4" aria-hidden="true" />
              Print or PDF
              <kbd className="ml-1 hidden rounded-xs border border-border px-1 text-xs text-text-3 lg:inline">
                ⌘P
              </kbd>
            </Button>
          </>
        }
      />
      {REPORTS[report].dating === 'month' ? <LedgerAbout report={report} /> : null}
      {!online && view ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-border bg-am-bg px-4 py-2.5 text-am"
        >
          <WifiOff className="mt-0.5 size-4 flex-none" aria-hidden="true" />
          <p>
            <span className="font-semibold">
              {offlineSince() ? `Offline since ${clock(offlineSince() ?? 0)}.` : 'Offline.'}
            </span>{' '}
            Showing the report as loaded at {clock(query.dataUpdatedAt)}.{' '}
            {isRegister
              ? 'Exporting the register needs a connection so it can be recorded.'
              : 'Print and Excel still work.'}
          </p>
        </div>
      ) : null}
      <Filters report={report} view={view} search={search} onSearch={onSearch} />
      {query.isPending ? (
        <ReportSkeleton bodyOnly />
      ) : query.isError && !view ? (
        <ReportError
          message={problemMessage(query.error)}
          dates={errorCode(query.error) === 'REPORT_DATES'}
          onRetry={() => void query.refetch()}
          onReset={() => onSearch({ date: undefined, from: undefined, to: undefined })}
        />
      ) : view?.empty ? (
        <EmptyState
          icon={REPORT_ICONS[report]}
          tone="brand"
          action={
            view.date ? (
              <Button
                className="max-lg:h-11"
                onClick={() => onSearch({ date: addDays(view.date as string, -1) })}
              >
                See {cellText('date', addDays(view.date, -1))}
              </Button>
            ) : null
          }
        >
          {view.empty}
        </EmptyState>
      ) : view ? (
        <>
          {/* The browser's own Print would skip the recorded export: the register prints only
              through Print or PDF. */}
          {isRegister ? (
            <p className="hidden print:block">
              Print the guest register with Print or PDF on the page, so the export is recorded.
            </p>
          ) : null}
          <div className={isRegister ? 'print:hidden' : undefined}>
            <ReportBody view={view} stale={query.isPlaceholderData} />
          </div>
        </>
      ) : null}
      {exporting && view ? (
        <RegisterExport
          format={exporting}
          view={view}
          online={online}
          onClose={() => setExporting(undefined)}
        />
      ) : null}
    </div>
  )
}

function ReportBody({ view, stale }: { view: ReportView; stale: boolean }) {
  const summary = pnlSummary(view)
  const figures = figureWidth(view)
  return (
    <article
      aria-label={`${view.title}, ${coverLabel(view)}`}
      aria-busy={stale || undefined}
      className={cn(
        'overflow-hidden rounded-lg border border-border bg-surface shadow-card transition-opacity',
        stale && 'opacity-60',
      )}
    >
      {summary ? (
        <p className="num border-b border-border px-4 py-3 text-[15px] font-medium">{summary}</p>
      ) : null}
      {view.figures.length ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-border px-4 py-4 lg:grid-cols-4">
          {view.figures.map((f) => (
            <div key={f.label} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-[13px] font-medium text-text-2">{f.label}</dt>
              <dd
                className={cn(
                  'num text-[22px] leading-tight font-semibold tracking-[-0.02em]',
                  f.tone === 'amber' && 'text-am',
                  f.tone === 'rose' && 'text-ro',
                )}
              >
                {cellText(f.kind, f.value)}
              </dd>
              {f.context ? <dd className="num text-sm text-text-2">{f.context}</dd> : null}
            </div>
          ))}
        </dl>
      ) : null}
      <div className="flex flex-col divide-y divide-border">
        {view.tables.map((table, index) => (
          <ReportTable
            key={table.title ?? index}
            table={table}
            label={view.title}
            figures={figures}
          />
        ))}
      </div>
      <footer className="flex flex-col gap-1 border-t border-border bg-surface-2 px-4 py-3 text-sm text-text-2 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
        <div className="flex flex-col gap-0.5">
          {view.truncated ? (
            <p className="font-medium text-am">Showing the first 2,000 rows. Narrow the dates.</p>
          ) : null}
          {view.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
        <p className="num flex-none text-text-3">
          {view.source} · generated {clock(view.generatedAt, view.hotel.timeZone)}
        </p>
      </footer>
    </article>
  )
}

const DATE_INPUT =
  'h-11 rounded-sm border border-border-strong bg-surface px-2.5 text-sm text-text lg:h-8 num'

function Filters({
  report,
  view,
  search,
  onSearch,
}: {
  report: ReportKey
  view: ReportView | undefined
  search: ReportSearch
  onSearch: OnReportSearch
}) {
  const dating = REPORTS[report].dating
  const latest = view?.latest ?? undefined
  const [foreign, setForeign] = useState(search.foreign ?? false)
  // Back and forward move the URL: the box follows it.
  useEffect(() => setForeign(search.foreign ?? false), [search.foreign])
  if (dating === 'now') {
    return (
      <p className="text-sm text-text-2">
        As of now{view ? ` · business date ${cellText('date', view.hotel.businessDate)}` : ''}
      </p>
    )
  }
  // A ledger month: any day of it goes in the address as `date`.
  if (dating === 'month') {
    return <LedgerFilters report={report} view={view} search={search} onSearch={onSearch} />
  }
  if (dating === 'period' || dating === 'closed_period') {
    return (
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium text-text-2">
          From
          <input
            type="date"
            className={DATE_INPUT}
            value={search.from ?? view?.from ?? ''}
            max={search.to ?? view?.to ?? latest}
            onChange={(event) => event.target.value && onSearch({ from: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-text-2">
          To
          <input
            type="date"
            className={DATE_INPUT}
            value={search.to ?? view?.to ?? ''}
            min={search.from ?? view?.from ?? undefined}
            max={latest}
            onChange={(event) => event.target.value && onSearch({ to: event.target.value })}
          />
        </label>
        <p className="pb-2 text-sm text-text-3 lg:pb-1.5">
          {dating === 'closed_period' ? 'Business dates closed by night audit' : 'Business dates'}
          {' · up to 92 days'}
        </p>
      </div>
    )
  }
  const label =
    dating === 'night'
      ? 'In house the night of'
      : dating === 'closed_day'
        ? 'Business date'
        : 'Date'
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-sm font-medium text-text-2">
        {label}
        <input
          type="date"
          className={DATE_INPUT}
          value={search.date ?? view?.date ?? ''}
          max={latest}
          onChange={(event) => event.target.value && onSearch({ date: event.target.value })}
        />
      </label>
      {report === 'register' ? (
        <label className="flex items-center gap-2 pb-2 text-sm font-medium max-lg:min-h-11 lg:pb-1.5">
          <input
            type="checkbox"
            className="size-4 accent-pri"
            checked={foreign}
            onChange={(event) => {
              // Ticks at once; the URL (and the report) follow.
              setForeign(event.target.checked)
              onSearch({ foreign: event.target.checked || undefined })
            }}
          />
          Foreign nationals only
        </label>
      ) : null}
    </div>
  )
}

function ReportError({
  message,
  dates,
  onRetry,
  onReset,
}: {
  message: string
  dates: boolean
  onRetry: () => void
  onReset: () => void
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-lg border border-border bg-surface p-5 shadow-card"
    >
      <p className="font-semibold">{dates ? message : "Couldn't build the report"}</p>
      {dates ? null : <p className="text-text-2">Nothing changed. {message}</p>}
      <Button className="max-lg:h-11" onClick={dates ? onReset : onRetry}>
        {dates ? 'Back to the default dates' : 'Try again'}
      </Button>
    </div>
  )
}

function ReportSkeleton({ bodyOnly }: { bodyOnly?: boolean }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading the report"
      className="flex flex-col gap-4"
    >
      {bodyOnly ? null : <span className="h-10 w-64 animate-pulse rounded-sm bg-surface-2" />}
      <span className="h-24 animate-pulse rounded-lg bg-surface-2" />
      <span className="h-72 animate-pulse rounded-lg bg-surface-2" />
    </div>
  )
}
