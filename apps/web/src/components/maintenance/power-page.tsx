// Assets & power (design #13 MaintPower; spec: docs/specs/stage-2-power-log.md): a hotel page. The
// header line (the week and the price of the last delivery), four tiles (diesel per occupied room
// this month against the target, diesel used over 7 days, grid hours a day, the tank level), the
// last 7 business dates as a table (day cards on a phone) with the deliveries under it, and the
// hotel's generators. Log today's readings, or a day's Edit, opens the sheet.
import { useQuery } from '@tanstack/react-query'
import { formatQuantity, type Generator, type PowerLog, type PowerLogDay } from '@vento/shared'
import { AlertTriangle, Fuel, Gauge, Pencil, Plus, Sun, Zap } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { TD, TH } from '@/components/settings/table-styles'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { StatTile } from '@/components/ui/stat-tile'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { offlineSince, useOnline } from '@/offline/connection'
import { type PowerLogCommand, type Queued, useOutbox } from '@/offline/outbox'
import {
  dayLabel,
  deliveryWords,
  gridChangeWords,
  headerLine,
  naira,
  overTarget,
  tankWords,
  todayWords,
} from './power-model'

const PowerSheet = lazy(() => import('./power-sheet').then((m) => ({ default: m.PowerSheet })))
const GeneratorDialog = lazy(() =>
  import('./power-setup').then((m) => ({ default: m.GeneratorDialog })),
)
const TargetDialog = lazy(() => import('./power-setup').then((m) => ({ default: m.TargetDialog })))

const DASH = '–'

export function PowerPage() {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('Assets & power')
  if (me.isPending || !scope) return <PowerSkeleton />
  if (!me.can('power_log.view') && !me.can('power_log.manage')) {
    return <NoAccess what="the power and diesel log" ask="Ask your GM if you need it." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Assets & power" scope="pick" />
        <PickHotel title="The power and diesel log is per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelPower key={scope.hotel.id} propertyId={scope.hotel.id} memberId={me.data?.member.id} />
  )
}

type Editing =
  | { kind: 'day'; date: string }
  | { kind: 'generator'; generator: Generator | undefined }

function HotelPower({
  propertyId,
  memberId,
}: {
  propertyId: string
  memberId: string | undefined
}) {
  const online = useOnline()
  const query = useQuery(orpc.powerLog.get.queryOptions({ input: { propertyId } }))
  const outbox = useOutbox()
  const [editing, setEditing] = useState<Editing>()
  const [targeting, setTargeting] = useState(false)
  const data = query.data
  // Readings saved on this device and not sent yet, by date.
  const waiting = new Set(
    outbox
      .filter(
        (item): item is Extract<Queued, PowerLogCommand> =>
          item.kind === 'powerLog.save' &&
          item.state === 'waiting' &&
          item.input.propertyId === propertyId,
      )
      .map((item) => item.input.businessDate),
  )
  const canLog = Boolean(data?.canManage && memberId)
  const logDay = (date: string) => setEditing({ kind: 'day', date })

  const header = (
    <PageHeader
      title="Assets & power"
      description={data ? <span className="num">{headerLine(data)}</span> : undefined}
      actions={
        canLog && data ? (
          <Button
            variant="primary"
            className="max-lg:h-11"
            onClick={() => logDay(data.hotel.businessDate)}
          >
            <Plus className="size-4" aria-hidden="true" />
            Log today's readings
          </Button>
        ) : undefined
      }
    />
  )

  const body = query.isPending ? (
    <PowerSkeleton />
  ) : !data ? (
    <EmptyState
      icon={AlertTriangle}
      action={
        <Button className="max-lg:h-11" onClick={() => query.refetch()} loading={query.isFetching}>
          Try again
        </Button>
      }
    >
      {query.error ? problemMessage(query.error) : "The power log didn't load. Try again."}
    </EmptyState>
  ) : (
    <>
      <Tiles log={data} onTarget={data.canSetTarget ? () => setTargeting(true) : undefined} />
      <Days log={data} waiting={waiting} onEdit={canLog ? logDay : undefined} />
      <Generators
        log={data}
        onEdit={canLog ? (generator) => setEditing({ kind: 'generator', generator }) : undefined}
      />
    </>
  )

  return (
    <div className="flex flex-col gap-4">
      <PowerOffline online={online} savedAt={query.dataUpdatedAt} />
      {header}
      {body}
      <Suspense fallback={null}>
        {editing?.kind === 'day' && data && memberId ? (
          <PowerSheet
            log={data}
            date={editing.date}
            memberId={memberId}
            onClose={() => setEditing(undefined)}
          />
        ) : null}
        {editing?.kind === 'generator' && data ? (
          <GeneratorDialog
            propertyId={data.hotel.id}
            generator={editing.generator}
            onClose={() => setEditing(undefined)}
          />
        ) : null}
        {targeting && data ? (
          <TargetDialog
            propertyId={data.hotel.id}
            target={data.target}
            onClose={() => setTargeting(false)}
          />
        ) : null}
      </Suspense>
    </div>
  )
}

function Tiles({ log, onTarget }: { log: PowerLog; onTarget: (() => void) | undefined }) {
  const { mtd, used, grid, tank } = log.tiles
  const over = overTarget(mtd.perRoom, log.target)
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatTile
        icon={Fuel}
        label="Diesel per occupied room · MTD"
        tone={over ? 'amber' : 'violet'}
        value={
          <span className={cn(over && 'text-am')}>{mtd.perRoom ? naira(mtd.perRoom) : DASH}</span>
        }
        context={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{log.target ? `Target ${naira(log.target)}` : 'No target set'}</span>
            {mtd.perRoom ? null : <span>Shows after night audit</span>}
            {onTarget ? (
              <button
                type="button"
                onClick={onTarget}
                className="font-medium text-pri-ink underline-offset-2 hover:underline"
              >
                {log.target ? 'Change target' : 'Set target'}
              </button>
            ) : null}
          </span>
        }
      />
      <StatTile
        icon={Gauge}
        label="Diesel used · 7 days"
        tone="blue"
        value={`${formatQuantity(used.litres)} L`}
        context={used.cost ? naira(used.cost) : 'No delivery price yet'}
      />
      <StatTile
        icon={Zap}
        label="Grid supply"
        tone="emerald"
        value={grid.average ? `${grid.average} h/day` : DASH}
        context={gridChangeWords(grid.average, grid.previous)}
      />
      <StatTile
        icon={Sun}
        label="Tank level"
        tone="slate"
        value={tank.percent === null ? DASH : `${tank.percent}%`}
        context={tankWords(tank)}
      />
    </div>
  )
}

function Days({
  log,
  waiting,
  onEdit,
}: {
  log: PowerLog
  waiting: ReadonlySet<string>
  onEdit: ((date: string) => void) | undefined
}) {
  const diesel = log.generators.length > 0
  const today = log.hotel.businessDate
  const dateCell = (day: PowerLogDay) => (
    <span className="flex flex-col">
      <span className="font-medium whitespace-nowrap">{dayLabel(day.businessDate)}</span>
      {day.businessDate === today ? (
        <span className="text-sm text-text-3">{todayWords(day.savedAt, log.hotel.timeZone)}</span>
      ) : null}
      {waiting.has(day.businessDate) ? (
        <StatusBadge tone="amber" className="mt-1 w-fit">
          Saved on this device
        </StatusBadge>
      ) : null}
    </span>
  )
  const value = (v: string | null, f: (s: string) => string = (s) => s) =>
    v === null ? DASH : f(v)
  const perRoom = (day: PowerLogDay) =>
    day.perRoom ? (
      <span className={cn(overTarget(day.perRoom, log.target) && 'font-semibold text-am')}>
        {naira(day.perRoom)}
      </span>
    ) : day.saved && day.occupied === null ? (
      <span className="text-text-3">– at night audit</span>
    ) : (
      DASH
    )
  const added = (day: PowerLogDay) =>
    day.dieselAdded === null || day.dieselAdded === '0.0' ? DASH : formatQuantity(day.dieselAdded)

  return (
    <section aria-labelledby="power-days" className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
        <div className="border-b border-border px-4 py-3">
          <h2 id="power-days" className="font-semibold">
            Power and diesel log
          </h2>
          <p className="text-sm text-text-2">
            Generator hours from the meter, entered by the shift technician
          </p>
        </div>
        {/* Phones: a card per day, newest first. */}
        <ul className="flex flex-col divide-y divide-border lg:hidden">
          {[...log.days].reverse().map((day) => (
            <li key={day.businessDate} className="flex flex-col gap-2 px-4 py-3">
              <div className="flex items-start justify-between gap-2">
                {dateCell(day)}
                {onEdit ? (
                  <Button
                    variant={day.saved ? 'default' : 'primary'}
                    className="max-lg:h-11"
                    onClick={() => onEdit(day.businessDate)}
                    aria-label={`${day.saved ? 'Edit' : 'Log'} ${dayLabel(day.businessDate)}`}
                  >
                    {day.saved ? 'Edit' : 'Log'}
                  </Button>
                ) : null}
              </div>
              {day.saved ? (
                <dl className="num grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  <dt className="text-text-2">Grid</dt>
                  <dd>{value(day.gridHours)} h</dd>
                  <dt className="text-text-2">Generator</dt>
                  <dd>{value(day.generatorHours)} h</dd>
                  <dt className="text-text-2">Solar</dt>
                  <dd>{value(day.solarKwh, formatQuantity)} kWh</dd>
                  {diesel ? (
                    <>
                      <dt className="text-text-2">Diesel used</dt>
                      <dd>{value(day.dieselUsed, formatQuantity)} L</dd>
                      <dt className="text-text-2">Diesel added</dt>
                      <dd>{added(day)}</dd>
                      <dt className="text-text-2">Cost</dt>
                      <dd>{value(day.cost, naira)}</dd>
                      <dt className="text-text-2">Per occupied room</dt>
                      <dd>{perRoom(day)}</dd>
                    </>
                  ) : null}
                </dl>
              ) : (
                <p className="text-sm text-text-2">Nothing logged yet.</p>
              )}
            </li>
          ))}
        </ul>
        <div className="overflow-x-auto max-lg:hidden">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                <th scope="col" className={cn(TH, 'pl-4')}>
                  Date
                </th>
                <th scope="col" className={cn(TH, 'text-right')}>
                  Grid h
                </th>
                <th scope="col" className={cn(TH, 'text-right')}>
                  Generator h
                </th>
                <th scope="col" className={cn(TH, 'text-right')}>
                  Solar kWh
                </th>
                {diesel ? (
                  <>
                    <th scope="col" className={cn(TH, 'text-right')}>
                      Diesel added L
                    </th>
                    <th scope="col" className={cn(TH, 'text-right')}>
                      Diesel used L
                    </th>
                    <th scope="col" className={cn(TH, 'text-right')}>
                      Cost
                    </th>
                    <th scope="col" className={cn(TH, 'text-right')}>
                      Occupied rooms
                    </th>
                    <th scope="col" className={cn(TH, 'text-right')}>
                      Per occupied room
                    </th>
                  </>
                ) : null}
                {onEdit ? (
                  <th scope="col" className={cn(TH, 'pr-4')}>
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="num divide-y divide-border">
              {log.days.map((day) => (
                <tr key={day.businessDate}>
                  <td className={cn(TD, 'pl-4')}>{dateCell(day)}</td>
                  <td className={cn(TD, 'text-right')}>{value(day.gridHours)}</td>
                  <td className={cn(TD, 'text-right')}>{value(day.generatorHours)}</td>
                  <td className={cn(TD, 'text-right')}>{value(day.solarKwh, formatQuantity)}</td>
                  {diesel ? (
                    <>
                      <td className={cn(TD, 'text-right')}>{added(day)}</td>
                      <td className={cn(TD, 'text-right')}>
                        {value(day.dieselUsed, formatQuantity)}
                      </td>
                      <td className={cn(TD, 'text-right')}>{value(day.cost, naira)}</td>
                      <td className={cn(TD, 'text-right')}>
                        {day.occupied === null ? DASH : day.occupied}
                      </td>
                      <td className={cn(TD, 'text-right')}>{perRoom(day)}</td>
                    </>
                  ) : null}
                  {onEdit ? (
                    <td className={cn(TD, 'pr-4 text-right')}>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onEdit(day.businessDate)}
                        aria-label={`${day.saved ? 'Edit' : 'Log'} ${dayLabel(day.businessDate)}`}
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                        {day.saved ? 'Edit' : 'Log'}
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {log.deliveries.map((delivery) => (
        <p key={delivery.businessDate} className="num text-sm text-text-2">
          {deliveryWords(delivery)}
        </p>
      ))}
    </section>
  )
}

function Generators({
  log,
  onEdit,
}: {
  log: PowerLog
  onEdit: ((generator?: Generator) => void) | undefined
}) {
  return (
    <Card className="flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="font-semibold">Generators</h2>
        {onEdit ? (
          <Button className="max-lg:h-11" onClick={() => onEdit()}>
            <Plus className="size-4" aria-hidden="true" />
            Add generator
          </Button>
        ) : null}
      </div>
      {log.generators.length === 0 ? (
        <p className="px-4 py-3 text-sm text-text-2">
          No generators yet. Add one to log its diesel; grid and solar can be logged without.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {log.generators.map((generator) => (
            <li key={generator.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="flex min-w-0 flex-col">
                <span className="font-medium break-words">{generator.name}</span>
                <span className="num text-sm text-text-2">
                  Tank {formatQuantity(String(generator.tankLitres))} L
                </span>
              </span>
              {onEdit ? (
                <Button
                  variant="ghost"
                  className="max-lg:h-11"
                  onClick={() => onEdit(generator)}
                  aria-label={`Edit ${generator.name}`}
                >
                  <Pencil className="size-3.5" aria-hidden="true" />
                  Edit
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function PowerOffline({ online, savedAt }: { online: boolean; savedAt: number }) {
  if (online) return null
  const since = offlineSince()
  const clock = (at: number) =>
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(at)
  return (
    <div role="status" className="rounded-lg border border-border bg-am-bg px-4 py-2.5 text-am">
      <span className="font-semibold">{since ? `Offline since ${clock(since)}.` : 'Offline.'}</span>{' '}
      {savedAt ? `Last updated ${clock(savedAt)}. ` : ''}Readings logged on a phone are saved on it
      and sent when you're back; on a computer, saving needs a connection.
    </div>
  )
}

function PowerSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading the power and diesel log"
      className="flex flex-col gap-4"
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((n) => (
          <span key={n} className="h-24 animate-pulse rounded-md bg-surface-2" />
        ))}
      </div>
      <span className="h-64 animate-pulse rounded-md bg-surface-2" />
    </div>
  )
}
