// Restaurant & bar › Outlets and tables (design #38 MenuOutlets; spec: stage-3-outlets-and-menus.md):
// the hotel's outlets (kind, closing time, price basis, tables), one outlet's tables by area as tiles
// (round, square or rectangle, with their seats), and the kitchen and bar stations with the outlets
// they serve, and each outlet's menu on guests' phones with Print QR (brick 2b). Add or a tile opens
// its dialog. Tiles keep a simple order (by area, then name); free
// placement on a floor plan waits for a pilot that needs it. Changes need a connection.
import { useQuery } from '@tanstack/react-query'
import {
  closesWords,
  OUTLET_KIND_LABELS,
  type Outlet,
  type PosSetup,
  type PosTable,
  PRICE_BASIS_LABELS,
  type Station,
  takesTables,
} from '@vento/shared'
import { AlertTriangle, Pencil, Plus, Store } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { RowsSkeleton } from '@/components/settings/load-states'
import { SettingsOffline } from '@/components/settings/offline-note'
import { TD, TH } from '@/components/settings/table-styles'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Segmented } from '@/components/ui/segmented'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { GuestMenuCard } from './guest-menu-card'
import { MENU_OFFLINE, NEEDS_CONNECTION, shapeClass } from './parts'

const OutletDialog = lazy(() =>
  import('./outlet-dialogs').then((m) => ({ default: m.OutletDialog })),
)
const TableDialog = lazy(() => import('./outlet-dialogs').then((m) => ({ default: m.TableDialog })))
const StationDialog = lazy(() =>
  import('./outlet-dialogs').then((m) => ({ default: m.StationDialog })),
)

export function OutletsPage() {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('Outlets and tables')
  if (me.isPending || !scope) return <RowsSkeleton rows={5} label="Loading outlets" />
  if (!me.can('pos.setup')) {
    return <NoAccess what="outlets and tables" ask="Ask your GM if you need it." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Outlets and tables" scope="pick" />
        <PickHotel title="Each hotel has its own outlets. Pick a hotel." />
      </div>
    )
  }
  return <HotelOutlets key={scope.hotel.id} propertyId={scope.hotel.id} />
}

type Editing =
  | { kind: 'outlet'; outlet: Outlet | undefined }
  | { kind: 'table'; outlet: Outlet; table: PosTable | undefined; area: string | undefined }
  | { kind: 'station'; station: Station | undefined }

function HotelOutlets({ propertyId }: { propertyId: string }) {
  const online = useOnline()
  const setup = useQuery(orpc.pos.setup.queryOptions({ input: { propertyId } }))
  const [editing, setEditing] = useState<Editing>()
  const data = setup.data
  const canEdit = Boolean(data?.canEdit)
  const lock = { disabled: !online, title: online ? undefined : NEEDS_CONNECTION }

  return (
    <div className="flex flex-col gap-4">
      <SettingsOffline note={MENU_OFFLINE} />
      <PageHeader
        title="Outlets and tables"
        actions={
          canEdit ? (
            <Button
              variant="primary"
              className="max-lg:h-11"
              {...lock}
              onClick={() => setEditing({ kind: 'outlet', outlet: undefined })}
            >
              <Plus className="size-4" aria-hidden="true" />
              Add outlet
            </Button>
          ) : undefined
        }
      />
      {setup.isPending ? (
        <RowsSkeleton rows={5} label="Loading outlets" />
      ) : !data ? (
        <EmptyState
          icon={AlertTriangle}
          action={
            <Button
              variant="primary"
              className="max-lg:h-11"
              loading={setup.isFetching}
              onClick={() => setup.refetch()}
            >
              Try again
            </Button>
          }
        >
          <span className="flex flex-col gap-1">
            <span className="font-semibold text-text">Couldn't load this page</span>
            <span>
              {setup.error && online
                ? problemMessage(setup.error)
                : 'Nothing you did was lost. Try again in a moment.'}
            </span>
          </span>
        </EmptyState>
      ) : data.outlets.length === 0 ? (
        <EmptyState
          icon={Store}
          tone="brand"
          action={
            canEdit ? (
              <Button
                variant="primary"
                className="max-lg:h-11"
                {...lock}
                onClick={() => setEditing({ kind: 'outlet', outlet: undefined })}
              >
                Add outlet
              </Button>
            ) : undefined
          }
        >
          <span className="flex flex-col gap-1">
            <span className="font-semibold text-text">No outlets yet</span>
            <span>
              Add each restaurant, bar and room service, then the tables and the kitchen and bar
              stations.
            </span>
          </span>
        </EmptyState>
      ) : (
        <>
          <TableMap
            setup={data}
            canEdit={canEdit}
            lock={lock}
            onEdit={(outlet, table, area) => setEditing({ kind: 'table', outlet, table, area })}
          />
          <Outlets
            setup={data}
            canEdit={canEdit}
            lock={lock}
            onEdit={(outlet) => setEditing({ kind: 'outlet', outlet })}
          />
          <GuestMenuCard setup={data} canEdit={canEdit} lock={lock} />
          <Stations
            setup={data}
            canEdit={canEdit}
            lock={lock}
            onEdit={(station) => setEditing({ kind: 'station', station })}
          />
        </>
      )}
      <Suspense fallback={null}>
        {editing?.kind === 'outlet' ? (
          <OutletDialog
            propertyId={propertyId}
            outlet={editing.outlet}
            onClose={() => setEditing(undefined)}
          />
        ) : null}
        {editing?.kind === 'table' ? (
          <TableDialog
            propertyId={propertyId}
            outlet={editing.outlet}
            table={editing.table}
            area={editing.area}
            onClose={() => setEditing(undefined)}
          />
        ) : null}
        {editing?.kind === 'station' && data ? (
          <StationDialog
            propertyId={propertyId}
            outlets={data.outlets}
            station={editing.station}
            onClose={() => setEditing(undefined)}
          />
        ) : null}
      </Suspense>
    </div>
  )
}

type Lock = { disabled: boolean; title: string | undefined }

// "16 tables", or "orders by room" for room service (brick 6b).
const tablesWords = (outlet: Outlet) =>
  !takesTables(outlet.kind)
    ? 'orders by room'
    : outlet.tables === 1
      ? '1 table'
      : `${outlet.tables} tables`

const cardHead = 'flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5'

function TableMap({
  setup,
  canEdit,
  lock,
  onEdit,
}: {
  setup: PosSetup
  canEdit: boolean
  lock: Lock
  onEdit: (outlet: Outlet, table: PosTable | undefined, area: string | undefined) => void
}) {
  // Room service (brick 6b) has no tables.
  const seated = setup.outlets.filter((o) => takesTables(o.kind))
  const [outletId, setOutletId] = useState(seated[0]?.id ?? '')
  const outlet = seated.find((o) => o.id === outletId) ?? seated[0]
  const [chosenArea, setArea] = useState<string>()
  const area = chosenArea && outlet?.areas.includes(chosenArea) ? chosenArea : outlet?.areas[0]
  const tables = useQuery({
    ...orpc.pos.tables.queryOptions({
      input: { propertyId: setup.hotel.id, outletId: outlet?.id ?? '' },
    }),
    enabled: Boolean(outlet),
  })
  if (!outlet) return null
  const shown = (tables.data?.tables ?? []).filter((table) => table.area === area)
  return (
    <Card>
      <div className={cardHead}>
        <h2 className="min-w-0 grow font-semibold">
          {outlet.name}
          {area ? ` · ${area}` : ''}
        </h2>
        {canEdit ? (
          <Button className="max-lg:h-11" {...lock} onClick={() => onEdit(outlet, undefined, area)}>
            <Plus className="size-4" aria-hidden="true" />
            Add table
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-4 border-b border-border px-4 py-3">
        {seated.length > 1 ? (
          <Segmented
            label="Outlet"
            value={outlet.id}
            options={seated.map((o) => ({ value: o.id, label: o.name }))}
            onChange={(id) => {
              setOutletId(id)
              setArea(undefined)
            }}
          />
        ) : null}
        {outlet.areas.length > 0 && area ? (
          <Segmented
            label="Area"
            value={area}
            options={outlet.areas.map((name) => ({ value: name, label: name }))}
            onChange={setArea}
          />
        ) : null}
      </div>
      {tables.isPending ? (
        <RowsSkeleton rows={2} label="Loading tables" />
      ) : shown.length === 0 ? (
        <p className="px-4 py-6 text-text-2">
          No tables yet. Add each table with its area and seats, e.g. 12 · Terrace · 4 seats.
        </p>
      ) : (
        <ul aria-label={`${outlet.name} tables`} className="flex flex-wrap gap-3 bg-surface-2 p-4">
          {shown.map((table) => (
            <li key={table.id}>
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => onEdit(outlet, table, table.area)}
                className={cn(
                  'flex flex-col items-center justify-center border border-border-strong bg-surface font-semibold hover:bg-surface-2 disabled:cursor-default',
                  shapeClass(table.shape),
                )}
              >
                <span>{table.name}</span>
                <span className="num text-sm font-normal text-text-3">
                  {table.seats === 1 ? '1 seat' : `${table.seats} seats`}
                </span>
                <span className="sr-only">{canEdit ? ', edit' : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Outlets({
  setup,
  canEdit,
  lock,
  onEdit,
}: {
  setup: PosSetup
  canEdit: boolean
  lock: Lock
  onEdit: (outlet: Outlet) => void
}) {
  const edit = (outlet: Outlet) =>
    canEdit ? (
      <Button className="max-lg:h-11" {...lock} onClick={() => onEdit(outlet)}>
        <Pencil className="size-4" aria-hidden="true" />
        Edit
        <span className="sr-only"> {outlet.name}</span>
      </Button>
    ) : null
  const prices = (outlet: Outlet) =>
    outlet.pricesIncludeTaxes ? PRICE_BASIS_LABELS.incl : PRICE_BASIS_LABELS.excl
  return (
    <section
      aria-labelledby="pos-outlets"
      className="overflow-hidden rounded-lg border border-border bg-surface shadow-card"
    >
      <div className={cardHead}>
        <h2 id="pos-outlets" className="font-semibold">
          Outlets
        </h2>
      </div>
      <ul className="flex flex-col divide-y divide-border lg:hidden">
        {setup.outlets.map((outlet) => (
          <li key={outlet.id} className="flex items-start justify-between gap-2 px-4 py-3">
            <span className="flex min-w-0 flex-col">
              <span className="font-medium">{outlet.name}</span>
              <span className="text-sm text-text-2">
                {OUTLET_KIND_LABELS[outlet.kind]} · {closesWords(outlet.closesAt)} ·{' '}
                {tablesWords(outlet)}
              </span>
              <span className="text-sm text-text-3">{prices(outlet)}</span>
            </span>
            {edit(outlet)}
          </li>
        ))}
      </ul>
      <div className="overflow-x-auto max-lg:hidden">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr>
              <th scope="col" className={cn(TH, 'pl-4')}>
                Outlet
              </th>
              <th scope="col" className={TH}>
                Closes
              </th>
              <th scope="col" className={TH}>
                Prices
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                Tables
              </th>
              <th scope="col" className={cn(TH, 'pr-4')}>
                <span className="sr-only">Edit</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {setup.outlets.map((outlet) => (
              <tr key={outlet.id} className="border-b border-border last:border-0">
                <td className={cn(TD, 'pl-4')}>
                  <span className="flex flex-col">
                    <span className="font-medium">{outlet.name}</span>
                    <span className="text-sm text-text-3">{OUTLET_KIND_LABELS[outlet.kind]}</span>
                  </span>
                </td>
                <td className={cn(TD, 'num')}>
                  {outlet.closesAt === '00:00' ? 'Midnight' : outlet.closesAt}
                </td>
                <td className={TD}>{prices(outlet)}</td>
                <td className={cn(TD, 'num text-right')}>
                  {takesTables(outlet.kind) ? outlet.tables : 'By room'}
                </td>
                <td className={cn(TD, 'pr-4 text-right')}>{edit(outlet)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function Stations({
  setup,
  canEdit,
  lock,
  onEdit,
}: {
  setup: PosSetup
  canEdit: boolean
  lock: Lock
  onEdit: (station: Station | undefined) => void
}) {
  const outletName = new Map(setup.outlets.map((o) => [o.id, o.name]))
  return (
    <Card>
      <div className={cardHead}>
        <span className="flex min-w-0 grow flex-col">
          <h2 className="font-semibold">Stations</h2>
          <span className="text-sm text-text-2">
            Where each item's ticket goes. Printers and the kitchen display come next.
          </span>
        </span>
        {canEdit ? (
          <Button className="max-lg:h-11" {...lock} onClick={() => onEdit(undefined)}>
            <Plus className="size-4" aria-hidden="true" />
            Add station
          </Button>
        ) : null}
      </div>
      {setup.stations.length === 0 ? (
        <p className="px-4 py-6 text-text-2">
          No stations yet. Add one for each kitchen and bar, e.g. KITCHEN-1 or BAR-2.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {setup.stations.map((station) => (
            <li key={station.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="flex min-w-0 grow flex-col">
                <span className="num font-medium">{station.name}</span>
                <span className="text-sm text-text-2">
                  {station.outletIds
                    .map((id) => outletName.get(id))
                    .filter(Boolean)
                    .join(', ') || 'No outlet'}
                </span>
              </span>
              {canEdit ? (
                <Button className="max-lg:h-11" {...lock} onClick={() => onEdit(station)}>
                  Edit
                  <span className="sr-only"> {station.name}</span>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
