// Restaurant & bar › Orders (spec: docs/specs/stage-3-take-orders.md; design #11 POSTables, POSOrder,
// POSSwitch). Works out where the tablet is: one hotel (All hotels asks for one), its outlet (a
// registered tablet's home outlet, ?outlet= after Switch outlet, or the one this browser last
// used), then shows the table map (or, at a room-service outlet, its list of open orders) or, with
// ?check=, the order screen. The map refreshes every 15
// seconds online; offline it reads the copy saved on the tablet with its queued commands on top.

import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouteContext, useSearch } from '@tanstack/react-router'
import { POS_REFRESH_MS, type PosMenu } from '@vento/shared'
import { AlertTriangle } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo } from 'react'
import { PageNote } from '@/components/shell/page-link'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { useOutbox } from '@/offline/outbox'
import { ChooseOutlet, NotSetUp, PickOutlet } from './choose-outlet'
import { shownFloor } from './order-model'
import { OrderScreen } from './order-screen'
import { PosFrame } from './pos-frame'
import { RoomOrders } from './room-orders'
import { TableMap } from './table-map'
import { usePosCommands } from './use-pos'

const LAST_OUTLET = 'vento.posOutlet'

function remembered(): string | undefined {
  try {
    return localStorage.getItem(LAST_OUTLET) ?? undefined
  } catch {
    return undefined
  }
}

function remember(outletId: string) {
  try {
    localStorage.setItem(LAST_OUTLET, outletId)
  } catch {
    // Storage blocked: the browser asks again next time.
  }
}

export function PosPage() {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('Orders')
  if (me.isPending || !scope) return <PosLoading />
  if (!me.can('pos.order')) {
    return (
      <div className="p-4 sm:p-5">
        <NoAccess
          what="orders"
          ask="Only waiters, cashiers and F&B managers take orders. Ask your F&B manager."
        />
      </div>
    )
  }
  if (scope.kind === 'all') {
    return (
      <div className="p-4 sm:p-5">
        <PickHotel title="Each hotel has its own outlets. Pick a hotel." />
      </div>
    )
  }
  return <HotelPos key={scope.hotel.id} propertyId={scope.hotel.id} />
}

function HotelPos({ propertyId }: { propertyId: string }) {
  const me = useMe()
  const search = useSearch({ from: '/_app/pos' })
  const device = useQuery(orpc.pos.thisDevice.queryOptions())
  const menu = useQuery(orpc.pos.menu.queryOptions({ input: { propertyId } }))
  const { refetch: refetchMenu } = menu
  // One fetch at a time: a refetch already on its way isn't restarted.
  const staleMenu = useCallback(() => void refetchMenu({ cancelRefetch: false }), [refetchMenu])
  if (device.isPending || menu.isPending) return <PosLoading />
  if (menu.isError || !menu.data) return <PosError onRetry={() => void menu.refetch()} />
  const outlets = menu.data.outlets
  // A tablet of this hotel opens at its home outlet; another browser remembers its last one.
  const tablet = device.data?.device?.propertyId === propertyId ? device.data.device : null
  const live = (id: string | null | undefined) =>
    id && outlets.some((outlet) => outlet.id === id) ? id : undefined
  const outletId =
    live(search.outlet) ??
    (tablet
      ? live(tablet.homeOutletId)
      : (live(remembered()) ?? (outlets.length === 1 ? outlets[0]?.id : undefined)))
  if (!outletId) {
    if (outlets.length === 0) {
      return (
        <Centered
          title="No outlets yet"
          body={
            <>
              This hotel has no restaurant, bar or room service set up yet.{' '}
              <PageNote
                page="outlets"
                text="Add one in Restaurant & bar › Outlets and tables."
                ask="Ask your F&B manager to add one."
              />
            </>
          }
        />
      )
    }
    if (tablet) {
      // Choosing a tablet's outlet is setup: the F&B manager's own sign-in, never a PIN session.
      return me.can('pos.setup') && !me.data?.device ? (
        <ChooseOutlet tablet={tablet} outlets={outlets} />
      ) : (
        <NotSetUp />
      )
    }
    return <PickOutlet outlets={outlets} />
  }
  return (
    <Workspace
      propertyId={propertyId}
      outletId={outletId}
      menu={menu.data}
      onStaleMenu={staleMenu}
    />
  )
}

function Workspace({
  propertyId,
  outletId,
  menu,
  onStaleMenu,
}: {
  propertyId: string
  outletId: string
  menu: PosMenu
  onStaleMenu: () => void
}) {
  const me = useMe()
  const { user } = useRouteContext({ from: '/_app' })
  const online = useOnline()
  const queue = useOutbox()
  const navigate = useNavigate({ from: '/pos' })
  const { check: checkId } = useSearch({ from: '/_app/pos' })
  const floor = useQuery({
    ...orpc.pos.floor.queryOptions({ input: { propertyId, outletId } }),
    refetchInterval: online ? POS_REFRESH_MS : false,
  })
  const shown = useMemo(
    () => (floor.data ? shownFloor(floor.data, queue) : undefined),
    [floor.data, queue],
  )
  const commands = usePosCommands({
    propertyId,
    outletId,
    memberId: me.data?.member.id ?? '',
    serverName: user.name,
  })
  useEffect(() => remember(outletId), [outletId])
  // Night audit moved the business date on: fetch the menu again for the new day's tax rules, so
  // bills printed from here on use them (D10). Offline, the saved rules are the best there is.
  const businessDate = floor.data?.businessDate
  useEffect(() => {
    if (online && businessDate && menu.taxRulesDate && businessDate !== menu.taxRulesDate) {
      onStaleMenu()
    }
  }, [online, businessDate, menu.taxRulesDate, onStaleMenu])
  const outlet = menu.outlets.find((row) => row.id === outletId)
  const check = checkId ? shown?.checks.find((row) => row.id === checkId) : undefined

  let body: React.ReactNode
  if (!shown) {
    body = floor.isError ? <PosError onRetry={() => void floor.refetch()} /> : <PosLoading />
  } else if (check) {
    body = (
      <OrderScreen
        floor={shown}
        check={check}
        menu={menu}
        commands={commands}
        propertyId={propertyId}
        userName={user.name}
        onBack={() => void navigate({ search: (prev) => ({ ...prev, check: undefined }) })}
      />
    )
  } else if (outlet?.kind === 'room_service') {
    body = (
      <RoomOrders
        floor={shown}
        propertyId={propertyId}
        commands={commands}
        onOpen={(id) => void navigate({ search: (prev) => ({ ...prev, check: id }) })}
      />
    )
  } else {
    body = (
      <TableMap
        floor={shown}
        commands={commands}
        onOpen={(id) => void navigate({ search: (prev) => ({ ...prev, check: id }) })}
      />
    )
  }
  return (
    <PosFrame
      outlets={menu.outlets}
      outletId={outletId}
      outletName={outlet?.name ?? ''}
      onSwitch={(id) => void navigate({ search: { outlet: id } })}
      inCheck={Boolean(check)}
      userName={user.name}
    >
      {body}
    </PosFrame>
  )
}

export function PosLoading() {
  return (
    <div role="status" aria-label="Loading the tables" className="grid gap-3 p-4 sm:p-5">
      <span className="h-10 w-56 animate-pulse rounded-sm bg-surface-2" />
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-5">
        {Array.from({ length: 12 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity.
          <span key={i} className="h-24 animate-pulse rounded-md bg-surface-2" />
        ))}
      </div>
    </div>
  )
}

function PosError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3 p-4 sm:p-5" role="alert">
      <AlertTriangle className="size-6 text-am" aria-hidden="true" />
      <p className="font-medium">
        Couldn't load the tables. Nothing you did was lost. Try again in a moment.
      </p>
      <Button size="xl" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

function Centered({ title, body }: { title: string; body: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-2 p-6 text-center">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-text-2">{body}</p>
    </div>
  )
}
