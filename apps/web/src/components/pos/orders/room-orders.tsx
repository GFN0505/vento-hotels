// Room service by phone (spec: docs/specs/stage-3-room-service.md; no design, built from the table
// map's look). A room-service outlet has no tables: this list of open orders takes the table map's
// place, each with its room, the guest's name, items, total and minutes since it was taken. New order
// asks for the room; the tablet's saved in-house list names the guest ("Room 502 · Mr Daniel Mensah
// · in house"), offline too, and refuses a room with no guest. The server checks again at sync.
import { useQuery } from '@tanstack/react-query'
import {
  clockOf,
  itemsWords,
  minutesSince,
  noGuestInRoomWords,
  type PosCheck,
  type PosInHouseRoom,
  roomLineWords,
  roomOrders,
  tableState,
  totalWords,
} from '@vento/shared'
import { BellRing, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useOnline } from '@/offline/connection'
import type { ShownFloor } from './order-model'
import type { PosCommands } from './use-pos'

type Props = {
  floor: ShownFloor
  propertyId: string
  commands: PosCommands
  onOpen: (checkId: string) => void
}

// Minutes on the list move on without a refetch.
function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function RoomOrders({ floor, propertyId, commands, onOpen }: Props) {
  const now = useNow()
  const [asking, setAsking] = useState(false)
  const orders = roomOrders(floor.checks)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col">
          <h1 className="text-xl font-semibold">Room service orders</h1>
          <p className="num text-sm text-text-2">
            {orders.length === 0
              ? 'None open'
              : `${orders.length} open · oldest ${minutesSince(orders[orders.length - 1]?.openedAt ?? '', now)} min`}
          </p>
        </div>
        <Button variant="primary" size="xl" onClick={() => setAsking(true)}>
          <Plus className="size-5" aria-hidden="true" />
          New order
        </Button>
      </div>
      {orders.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-border-strong bg-surface px-4 py-10 text-center">
          <BellRing className="size-7 text-text-3" aria-hidden="true" />
          <p className="font-medium">No open room-service orders</p>
          <p className="text-text-2">When a guest calls, tap New order and type their room.</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2.5" aria-label="Open orders">
          {orders.map((check) => (
            <li key={check.id}>
              <OrderRow check={check} now={now} onOpen={() => onOpen(check.id)} />
            </li>
          ))}
        </ul>
      )}
      {asking ? (
        <NewOrderDialog
          propertyId={propertyId}
          onClose={() => setAsking(false)}
          onOpen={async (room) => {
            const id = await commands.openRoom(room)
            setAsking(false)
            onOpen(id)
          }}
        />
      ) : null}
    </div>
  )
}

// Read aloud between the row's blocks, so its name is "Room 502 · Mr Daniel Mensah · 2 items · …".
const SPACE = <span className="sr-only"> </span>
const DOT = <span className="sr-only"> · </span>

function OrderRow({ check, now, onOpen }: { check: PosCheck; now: number; onOpen: () => void }) {
  const minutes = minutesSince(check.openedAt, now)
  const unsent = check.lines.some((line) => line.status === 'new')
  // Amber, as on the table map, when it has waited over 25 minutes with nothing sent.
  const waiting = tableState([check], now) === 'waiting'
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'flex min-h-16 w-full items-center gap-4 rounded-md border-[1.5px] border-border bg-surface px-4 py-3 text-left hover:bg-surface-2',
        waiting && 'border-am-dot bg-am-bg hover:bg-am-bg',
      )}
    >
      <span className="flex w-20 flex-none flex-col text-pri-ink">
        <span className="text-xs font-semibold tracking-[0.04em] uppercase">Room</span>
        {SPACE}
        <span className="num text-2xl leading-tight font-semibold">{check.room?.number}</span>
      </span>
      {DOT}
      <span className="flex min-w-0 grow flex-col gap-0.5 text-text">
        <span className="truncate font-medium">{check.room?.guestName}</span>
        {DOT}
        <span className="num text-sm text-text-2">
          {itemsWords(check)} · {check.number ? `Check ${check.number}` : 'Saved on this device'} ·{' '}
          {clockOf(check.openedAt)} · {check.serverName.split(' ')[0]}
        </span>
      </span>
      {DOT}
      <span className="flex flex-none flex-col items-end gap-1">
        <span className="num text-lg font-semibold text-text">{totalWords(check.total)}</span>
        {DOT}
        <span className="flex items-center gap-1.5">
          {check.status === 'billed' ? <StatusBadge tone="blue">Billed</StatusBadge> : null}
          {unsent && !waiting ? <StatusBadge tone="amber">Not sent</StatusBadge> : null}
          <span className="num text-sm text-text-2">
            {waiting ? 'Waiting over 25 min' : `${minutes} min`}
          </span>
        </span>
      </span>
    </button>
  )
}

function NewOrderDialog({
  propertyId,
  onClose,
  onOpen,
}: {
  propertyId: string
  onClose: () => void
  onOpen: (room: PosInHouseRoom) => Promise<void>
}) {
  const online = useOnline()
  // Read again each time, so a guest who just checked in or out is seen; offline the saved copy answers.
  const list = useQuery({
    ...orpc.pos.inHouse.queryOptions({ input: { propertyId } }),
    staleTime: 0,
    refetchOnMount: 'always',
  })
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const number = typed.trim()
  const rooms = list.data?.rooms
  const room = findRoom(rooms, number)
  const loading = list.isPending && online
  const notSaved = !rooms && !loading

  return (
    <Dialog
      open
      onClose={onClose}
      title="New room-service order"
      description="Type the room the guest is calling from."
      footer={
        <>
          <Button size="xl" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="xl"
            variant="primary"
            loading={busy}
            disabled={!room}
            onClick={async () => {
              if (!room) return
              setBusy(true)
              await onOpen(room)
            }}
          >
            Open order
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!room || busy) return
          setBusy(true)
          await onOpen(room)
        }}
      >
        <Field
          label="Room number"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        {room ? (
          <p className="num font-medium" role="status">
            {roomLineWords(room)}
          </p>
        ) : null}
        {number && rooms && !room ? (
          <p role="alert" className="text-ro">
            {noGuestInRoomWords(number)}
          </p>
        ) : null}
        {notSaved ? (
          <p role="alert" className="text-ro">
            The in-house list isn't on this tablet yet. Connect once to load it.
          </p>
        ) : null}
      </form>
    </Dialog>
  )
}

function findRoom(rooms: readonly PosInHouseRoom[] | undefined, number: string) {
  return number ? rooms?.find((row) => row.roomNumber === number) : undefined
}
