// Restaurant & bar › Menu (design #38 MenuSetup, MenuItems, MenuItemsM; spec:
// docs/specs/stage-3-outlets-and-menus.md). A hotel page: the header line (outlets, items, price
// basis), filter pills (All, Food, Beverage, 86'd, Archived), then the items a page at a time with a
// price per outlet, modifiers, tax category, station and Available (a table on wide screens, cards on
// a phone). An item's name opens its sheet; Available flips in place. Offline the page reads from the
// copy saved on this device and changes wait for a connection.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type ItemShow,
  MENU_TAX_LABELS,
  type MenuItem,
  menuHeaderLine,
  menuPriceWords,
  modifiersWords,
  type PosSetup,
} from '@vento/shared'
import { AlertTriangle, List, Plus } from 'lucide-react'
import { Fragment, lazy, type ReactNode, Suspense, useState } from 'react'
import { toast } from 'sonner'
import { RowsSkeleton } from '@/components/settings/load-states'
import { SettingsOffline } from '@/components/settings/offline-note'
import { TD, TH } from '@/components/settings/table-styles'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { AvailableSwitch, MENU_OFFLINE, NEEDS_CONNECTION } from './parts'

const ItemSheet = lazy(() => import('./item-sheet').then((m) => ({ default: m.ItemSheet })))
const CategoriesDialog = lazy(() =>
  import('./categories-dialog').then((m) => ({ default: m.CategoriesDialog })),
)

const PAGE_SIZE = 50
const DASH = '–'

export function MenuPage() {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('Menu')
  if (me.isPending || !scope) return <RowsSkeleton rows={6} label="Loading the menu" />
  if (!me.can('pos.setup')) {
    return <NoAccess what="the menu" ask="Ask your GM if you need it." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Menu" scope="pick" />
        <PickHotel title="Each hotel has its own menu. Pick a hotel." />
      </div>
    )
  }
  return <HotelMenu key={scope.hotel.id} propertyId={scope.hotel.id} />
}

type Editing = MenuItem | 'new'

function HotelMenu({ propertyId }: { propertyId: string }) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const [show, setShow] = useState<ItemShow>('all')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Editing>()
  const [categories, setCategories] = useState(false)
  const setup = useQuery(orpc.pos.setup.queryOptions({ input: { propertyId } }))
  const items = useQuery({
    ...orpc.pos.items.queryOptions({ input: { propertyId, show, page, pageSize: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  })
  const data = setup.data
  const canEdit = Boolean(data?.canEdit)
  const refresh = () => queryClient.invalidateQueries({ queryKey: orpc.pos.key() })
  const available = useMutation({
    mutationFn: (ask: { id: string; available: boolean }) =>
      api.pos.setAvailable({ propertyId, ...ask }),
    onSuccess: (item) => {
      toast.success(item.available ? `${item.name} is back on` : `${item.name} is 86'd`)
      void refresh()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const restore = useMutation({
    mutationFn: (id: string) => api.pos.restoreItem({ propertyId, id }),
    onSuccess: (item) => {
      toast.success(`${item.name} is back on the menu`)
      void refresh()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const missing = data ? missingFirst(data) : undefined
  const pick = (next: ItemShow) => {
    setShow(next)
    setPage(1)
  }

  const header = (
    <PageHeader
      title="Menu"
      description={data ? <span className="num">{menuHeaderLine(data)}</span> : undefined}
      actions={
        canEdit ? (
          <>
            <Button
              className="max-lg:h-11"
              disabled={!online}
              title={online ? undefined : NEEDS_CONNECTION}
              onClick={() => setCategories(true)}
            >
              <List className="size-4" aria-hidden="true" />
              Categories
            </Button>
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={!online || Boolean(missing)}
              title={!online ? NEEDS_CONNECTION : missing}
              onClick={() => setEditing('new')}
            >
              <Plus className="size-4" aria-hidden="true" />
              Add item
            </Button>
          </>
        ) : undefined
      }
    />
  )

  let body: ReactNode
  if (setup.isPending) {
    body = <RowsSkeleton rows={7} label="Loading the menu" />
  } else if (!data) {
    body = (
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
    )
  } else if (data.items === 0 && show === 'all') {
    body = (
      <EmptyState
        icon={List}
        tone="brand"
        action={
          canEdit ? (
            missing === NO_CATEGORY ? (
              <Button variant="primary" className="max-lg:h-11" onClick={() => setCategories(true)}>
                Add a category
              </Button>
            ) : missing ? null : (
              <Button variant="primary" className="max-lg:h-11" onClick={() => setEditing('new')}>
                Add item
              </Button>
            )
          ) : undefined
        }
      >
        <span className="flex flex-col gap-1">
          <span className="font-semibold text-text">No menu yet</span>
          <span>{missing ?? 'Add items with a price at each outlet that sells them.'}</span>
        </span>
      </EmptyState>
    )
  } else {
    body = (
      <Items
        setup={data}
        page={items.data}
        loading={items.isPending}
        show={show}
        busy={available.isPending || restore.isPending}
        canEdit={canEdit}
        online={online}
        onOpen={setEditing}
        onAvailable={(item, on) => available.mutate({ id: item.id, available: on })}
        onRestore={(item) => restore.mutate(item.id)}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsOffline note={MENU_OFFLINE} />
      {header}
      {data && (data.items > 0 || show !== 'all') ? (
        <Filters show={show} unavailable={data.unavailable} onShow={pick} />
      ) : null}
      {body}
      {items.data ? (
        <Pagination
          page={items.data.page}
          pageSize={items.data.pageSize}
          total={items.data.total}
          onPage={setPage}
        />
      ) : null}
      <Suspense fallback={null}>
        {editing && data ? (
          <ItemSheet
            setup={data}
            item={editing === 'new' ? undefined : editing}
            canEdit={canEdit}
            onClose={() => setEditing(undefined)}
          />
        ) : null}
        {categories && data ? (
          <CategoriesDialog setup={data} onClose={() => setCategories(false)} />
        ) : null}
      </Suspense>
    </div>
  )
}

const NO_CATEGORY = 'Add a category first, e.g. Mains or Drinks.'

// What an item needs before it can be added: an outlet to sell it, a station to make it, a category.
function missingFirst(setup: PosSetup): string | undefined {
  if (setup.outlets.length === 0 || setup.stations.length === 0) {
    return 'Add an outlet and a station in Outlets and tables first.'
  }
  if (setup.categories.length === 0) return NO_CATEGORY
  return undefined
}

const SHOWS: { value: ItemShow; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'food', label: 'Food' },
  { value: 'beverage', label: 'Beverage' },
  { value: 'unavailable', label: "86'd" },
  { value: 'archived', label: 'Archived' },
]

function Filters({
  show,
  unavailable,
  onShow,
}: {
  show: ItemShow
  unavailable: number
  onShow: (show: ItemShow) => void
}) {
  return (
    <fieldset className="flex flex-wrap gap-1.5">
      <legend className="sr-only">Show</legend>
      {SHOWS.map((option) => {
        const active = show === option.value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onShow(option.value)}
            className={cn(
              'inline-flex h-11 items-center gap-1.5 rounded-full border px-3 text-sm font-medium lg:h-7',
              active
                ? 'border-pri bg-pri-soft text-pri-ink'
                : 'border-border-strong bg-surface text-text-2 hover:bg-surface-2',
            )}
          >
            {option.label}
            {option.value === 'unavailable' && unavailable > 0 ? (
              <span className="num text-text-3">{unavailable}</span>
            ) : null}
          </button>
        )
      })}
    </fieldset>
  )
}

type ItemsProps = {
  setup: PosSetup
  page: { items: MenuItem[] } | undefined
  loading: boolean
  show: ItemShow
  busy: boolean
  canEdit: boolean
  online: boolean
  onOpen: (item: MenuItem) => void
  onAvailable: (item: MenuItem, on: boolean) => void
  onRestore: (item: MenuItem) => void
}

function Items(props: ItemsProps) {
  const { setup, page, loading, show } = props
  if (loading || !page) return <RowsSkeleton rows={7} label="Loading items" />
  if (page.items.length === 0) {
    return (
      <EmptyState icon={List}>
        {show === 'unavailable'
          ? "Nothing is 86'd. Everything on the menu can be ordered."
          : show === 'archived'
            ? 'No archived items.'
            : 'No items here yet.'}
      </EmptyState>
    )
  }
  const category = new Map(setup.categories.map((c) => [c.id, c.name]))
  const station = new Map(setup.stations.map((s) => [s.id, s.name]))
  const priceAt = (item: MenuItem, outletId: string) => {
    const price = item.prices.find((p) => p.outletId === outletId)?.price
    return price ? menuPriceWords(price) : DASH
  }
  const name = (item: MenuItem) => (
    <button
      type="button"
      onClick={() => props.onOpen(item)}
      className="text-left font-medium text-text underline-offset-2 hover:underline"
    >
      {item.name}
    </button>
  )
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
      {/* Phones: a card per item. */}
      <ul className="flex flex-col divide-y divide-border lg:hidden">
        {page.items.map((item) => (
          <li key={item.id} className="flex flex-col gap-2 px-4 py-3">
            <div className="flex items-start justify-between gap-2">
              <span className="flex min-w-0 flex-col">
                {name(item)}
                <span className="text-sm text-text-3">
                  {[
                    category.get(item.categoryId),
                    MENU_TAX_LABELS[item.taxCategory],
                    station.get(item.stationId),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <Availability item={item} {...props} />
            </div>
            <dl className="num grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              {setup.outlets.map((outlet) => (
                <Fragment key={outlet.id}>
                  <dt className="text-text-2">{outlet.name}</dt>
                  <dd>{priceAt(item, outlet.id)}</dd>
                </Fragment>
              ))}
              <dt className="text-text-2">Modifiers</dt>
              <dd>{modifiersWords(item.groups)}</dd>
            </dl>
          </li>
        ))}
      </ul>
      <div className="overflow-x-auto max-lg:hidden">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr>
              <th scope="col" className={cn(TH, 'pl-4')}>
                Item
              </th>
              <th scope="col" className={TH}>
                Modifiers
              </th>
              {setup.outlets.map((outlet) => (
                <th key={outlet.id} scope="col" className={cn(TH, 'text-right')}>
                  {outlet.name}
                </th>
              ))}
              <th scope="col" className={TH}>
                Tax category
              </th>
              <th scope="col" className={TH}>
                Station
              </th>
              <th scope="col" className={cn(TH, 'pr-4')}>
                Available
              </th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((item) => (
              <tr key={item.id} className="border-b border-border last:border-0">
                <td className={cn(TD, 'pl-4')}>
                  <span className="flex flex-col">
                    {name(item)}
                    <span className="text-sm text-text-3">{category.get(item.categoryId)}</span>
                  </span>
                </td>
                <td className={cn(TD, 'text-sm text-text-2')}>{modifiersWords(item.groups)}</td>
                {setup.outlets.map((outlet) => (
                  <td key={outlet.id} className={cn(TD, 'num text-right')}>
                    {priceAt(item, outlet.id)}
                  </td>
                ))}
                <td className={TD}>{MENU_TAX_LABELS[item.taxCategory]}</td>
                <td className={TD}>{station.get(item.stationId) ?? DASH}</td>
                <td className={cn(TD, 'pr-4')}>
                  <Availability item={item} {...props} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Availability({
  item,
  busy,
  canEdit,
  online,
  onAvailable,
  onRestore,
}: ItemsProps & { item: MenuItem }) {
  const off = !online || busy
  const title = online ? undefined : NEEDS_CONNECTION
  if (item.archived) {
    return canEdit ? (
      <Button
        size="sm"
        className="max-lg:h-11"
        disabled={off}
        title={title}
        onClick={() => onRestore(item)}
      >
        Restore
        <span className="sr-only"> {item.name}</span>
      </Button>
    ) : (
      <StatusBadge>Archived</StatusBadge>
    )
  }
  if (!item.available) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <StatusBadge tone="rose">86'd</StatusBadge>
        <Button
          size="sm"
          variant="ghost"
          className="max-lg:h-11"
          disabled={off}
          title={title}
          onClick={() => onAvailable(item, true)}
        >
          Bring back
          <span className="sr-only"> {item.name}</span>
        </Button>
      </span>
    )
  }
  return (
    <span className="flex items-center gap-2">
      <AvailableSwitch
        checked
        label={`${item.name} available`}
        disabled={off}
        onChange={(on) => onAvailable(item, on)}
      />
      <span className="text-sm text-text-2">On</span>
    </span>
  )
}
