// The maintenance board (design #13 MaintBoard; spec: docs/specs/stage-2-work-orders.md, flow 4): a
// hotel page. Columns Open, Assigned, In progress and Resolved today; chips for the area and Mine;
// "6 open · 2 urgent · 2 rooms out of order". Refreshes every 5 seconds. On a phone the columns
// become a status chip row. A card opens its side panel; New work order reports a fault anywhere.
import { useQuery } from '@tanstack/react-query'
import { Navigate } from '@tanstack/react-router'
import {
  formatRateDate,
  type Property,
  WORK_ORDER_COLUMN_LABELS,
  WORK_ORDER_COLUMNS,
  type WorkOrderCard,
  type WorkOrderColumn,
  workOrderAge,
} from '@vento/shared'
import { AlertTriangle, Plus, Wrench } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useOfflineNote } from '@/components/shell/offline-banner'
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
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import {
  AREA_FILTER_LABELS,
  AREA_FILTERS,
  type AreaFilter,
  boardLine,
  clockAt,
  headlineOf,
  initialsOf,
  lanesOf,
  matchesArea,
  occupiedWords,
  shortName,
} from './board-model'
import { RefusedFaults } from './fault-mark'
import { PendingFaultCard, usePendingFaults } from './pending-faults'
import { WorkOrderPanel } from './work-order-panel'

const ReportSheet = lazy(() => import('./report-sheet').then((m) => ({ default: m.ReportSheet })))

// A fault reaching the server shows here within 5 seconds (spec, Success).
const REFRESH_MS = 5_000

type Props = {
  area: AreaFilter
  onArea: (area: AreaFilter) => void
}

export function MaintenanceBoardPage(props: Props) {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('Work orders')
  if (me.isPending || !scope) return <BoardSkeleton />
  if (!me.can('work_order.manage')) {
    // A power-log-only role lands on its tab.
    if (me.can('power_log.view') || me.can('power_log.manage')) {
      return <Navigate to="/maintenance/power" replace />
    }
    return <NoAccess what="the work orders board" ask="Ask your GM if you need it." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Work orders" scope="pick" />
        <PickHotel title="Work orders are per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelBoard
      key={scope.hotel.id}
      hotel={scope.hotel}
      memberId={me.data?.member.id}
      canReport={me.can('work_order.report')}
      {...props}
    />
  )
}

function HotelBoard({
  hotel,
  memberId,
  canReport,
  area,
  onArea,
}: Props & { hotel: Property; memberId: string | undefined; canReport: boolean }) {
  const query = useQuery({
    ...orpc.workOrders.board.queryOptions({ input: { propertyId: hotel.id } }),
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  })
  const [open, setOpen] = useState<string>()
  const [reporting, setReporting] = useState(false)
  const [lane, setLane] = useState<WorkOrderColumn>('open')
  const now = useNow()
  const data = query.data
  const shown = useMemo(
    () => (data ? data.items.filter((card) => matchesArea(card, area, memberId)) : []),
    [data, area, memberId],
  )
  const lanes = useMemo(() => lanesOf(shown), [shown])
  // D28: a fault saved on this device shows at the top of Open until it is sent.
  const pending = usePendingFaults(hotel.id, memberId)
  const pendingShown = area === 'all' ? pending : []
  // D28: one offline banner, the app's, saying what works here.
  useOfflineNote(
    "New faults are saved on this device and sent when you're back; changing a work order needs a connection.",
  )
  const mine = data ? data.items.filter((card) => matchesArea(card, 'mine', memberId)).length : 0

  // "N" opens New work order, as the design's key hint says.
  useEffect(() => {
    if (!canReport || !memberId) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.key !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return
      if (target?.closest('input, textarea, select, [contenteditable], dialog')) return
      event.preventDefault()
      setReporting(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canReport, memberId])

  const header = (
    <PageHeader
      title="Work orders"
      description={data ? <span className="num">{boardLine(data.counts)}</span> : undefined}
      actions={
        canReport && memberId ? (
          <Button variant="primary" className="max-lg:h-11" onClick={() => setReporting(true)}>
            <Plus className="size-4" aria-hidden="true" />
            New work order
            <kbd className="ml-1 text-xs opacity-80 max-lg:hidden">N</kbd>
          </Button>
        ) : undefined
      }
    />
  )

  const body = query.isPending ? (
    <BoardSkeleton />
  ) : !data ? (
    <EmptyState
      icon={AlertTriangle}
      action={
        <Button className="max-lg:h-11" onClick={() => query.refetch()} loading={query.isFetching}>
          Try again
        </Button>
      }
    >
      {query.error ? problemMessage(query.error) : "The board didn't load. Try again."}
    </EmptyState>
  ) : data.items.length === 0 && pending.length === 0 ? (
    <EmptyState
      icon={Wrench}
      tone="brand"
      action={
        canReport && memberId ? (
          <Button className="max-lg:h-11" onClick={() => setReporting(true)}>
            New work order
          </Button>
        ) : undefined
      }
    >
      No open work orders at {hotel.name}. Faults reported by the team show here.
    </EmptyState>
  ) : (
    <>
      <fieldset className="flex flex-wrap gap-1.5">
        <legend className="sr-only">Show work orders</legend>
        {AREA_FILTERS.map((f) => (
          <Chip key={f} active={area === f} onClick={() => onArea(f)}>
            {AREA_FILTER_LABELS[f]}
            {f === 'mine' ? (
              <span className={cn('num', area === f ? 'text-pri-ink' : 'text-text-3')}>{mine}</span>
            ) : null}
          </Chip>
        ))}
      </fieldset>
      {/* Phones: one column at a time, picked from a status chip row. */}
      <fieldset className="flex gap-1.5 overflow-x-auto lg:hidden">
        <legend className="sr-only">Status</legend>
        {WORK_ORDER_COLUMNS.map((c) => (
          <Chip key={c} active={lane === c} onClick={() => setLane(c)}>
            {WORK_ORDER_COLUMN_LABELS[c]}
            <span className={cn('num', lane === c ? 'text-pri-ink' : 'text-text-3')}>
              {lanes[c].length + (c === 'open' ? pendingShown.length : 0)}
            </span>
          </Chip>
        ))}
      </fieldset>
      {shown.length === 0 && pendingShown.length === 0 ? (
        <EmptyState
          icon={Wrench}
          action={
            <Button className="max-lg:h-11" onClick={() => onArea('all')}>
              Show all areas
            </Button>
          }
        >
          {area === 'mine'
            ? `Nothing assigned to you at ${hotel.name} right now.`
            : `No work orders in ${AREA_FILTER_LABELS[area].toLowerCase()} at ${hotel.name} right now.`}
        </EmptyState>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-4">
          {WORK_ORDER_COLUMNS.map((c) => (
            <section
              key={c}
              aria-labelledby={`lane-${c}`}
              className={cn(
                'flex min-w-0 flex-col gap-2 rounded-lg bg-surface-2 p-3',
                lane !== c && 'max-lg:hidden',
              )}
            >
              <div className="flex items-center justify-between px-1">
                <h2 id={`lane-${c}`} className="font-semibold">
                  {WORK_ORDER_COLUMN_LABELS[c]}
                </h2>
                <span className="num text-sm text-text-2">
                  {lanes[c].length + (c === 'open' ? pendingShown.length : 0)}
                </span>
              </div>
              {lanes[c].length === 0 && (c !== 'open' || pendingShown.length === 0) ? (
                <p className="px-1 py-3 text-sm text-text-2">None</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {c === 'open'
                    ? pendingShown.map((item) => (
                        <li key={item.input.idempotencyKey}>
                          <PendingFaultCard item={item} />
                        </li>
                      ))
                    : null}
                  {lanes[c].map((card) => (
                    <li key={card.id}>
                      <Card
                        card={card}
                        timeZone={data.hotel.timeZone}
                        now={now}
                        active={open === card.id}
                        onOpen={() => setOpen(card.id)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </>
  )

  return (
    <div className="flex flex-col gap-4">
      {header}
      <RefusedFaults memberId={memberId} />
      {body}
      {open && data ? (
        <WorkOrderPanel
          id={open}
          timeZone={data.hotel.timeZone}
          onClose={() => setOpen(undefined)}
        />
      ) : null}
      {reporting && memberId ? (
        <Suspense fallback={null}>
          <ReportSheet
            propertyId={hotel.id}
            memberId={memberId}
            onClose={() => setReporting(false)}
          />
        </Suspense>
      ) : null}
    </div>
  )
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-11 flex-none items-center gap-1.5 rounded-full border px-3 text-sm font-medium lg:h-8',
        active
          ? 'border-pri bg-pri-soft text-pri-ink'
          : 'border-border-strong bg-surface text-text-2 hover:bg-surface-2',
      )}
    >
      {children}
    </button>
  )
}

function Card({
  card,
  timeZone,
  now,
  active,
  onOpen,
}: {
  card: WorkOrderCard
  timeZone: string
  now: Date
  active: boolean
  onOpen: () => void
}) {
  const resolved = card.status === 'resolved'
  const occupied = occupiedWords(card)
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onOpen}
      className={cn(
        'flex w-full min-w-0 flex-col gap-1.5 rounded-[10px] border border-border bg-surface p-3 text-left shadow-card hover:bg-surface-2',
        active && 'ring-2 ring-brand',
      )}
    >
      <span className="flex items-start justify-between gap-2">
        <span className="num min-w-0 font-medium break-words">{headlineOf(card)}</span>
        {resolved ? <StatusBadge tone="emerald">Done</StatusBadge> : null}
      </span>
      {resolved ? null : (
        <span className="flex flex-wrap gap-1.5">
          {card.priority === 'urgent' ? <StatusBadge tone="rose">Urgent</StatusBadge> : null}
          {occupied ? (
            <StatusBadge tone={occupied === 'Occupied' ? 'blue' : 'slate'}>{occupied}</StatusBadge>
          ) : null}
          {card.outOfOrderTo ? (
            <StatusBadge tone="rose">OOO to {formatRateDate(card.outOfOrderTo, false)}</StatusBadge>
          ) : null}
        </span>
      )}
      {resolved ? (
        card.resolutionNote ? (
          <span className="text-sm text-text-2">{card.resolutionNote}</span>
        ) : null
      ) : (
        <span className="num text-sm text-text-2">
          {card.reportedByName ? `${card.reportedByName} · ` : ''}
          {clockAt(card.reportedAt, timeZone)}
        </span>
      )}
      {card.assignee && !resolved ? (
        <span className="flex items-center gap-1.5 text-sm text-text-2">
          <span
            aria-hidden="true"
            className="grid size-5 flex-none place-items-center rounded-full bg-pri-soft text-[10px] font-semibold text-pri-ink"
          >
            {initialsOf(card.assignee.name)}
          </span>
          {shortName(card.assignee.name)}
        </span>
      ) : null}
      <span className="num text-sm text-text-3">
        {card.number}
        {resolved ? '' : ` · ${workOrderAge(card.reportedAt, now)}`}
      </span>
    </button>
  )
}

// The age on each card moves on by the minute.
function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

function BoardSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading the work orders board"
      className="grid items-start gap-3 lg:grid-cols-4"
    >
      {['a', 'b', 'c', 'd'].map((key) => (
        <div key={key} className="flex flex-col gap-2 rounded-lg bg-surface-2 p-3">
          <span className="h-5 w-24 animate-pulse rounded-sm bg-surface-3" />
          {['1', '2'].map((n) => (
            <span key={n} className="h-24 animate-pulse rounded-[10px] bg-surface" />
          ))}
        </div>
      ))}
    </div>
  )
}
