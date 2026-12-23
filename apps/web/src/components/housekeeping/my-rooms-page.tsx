// My rooms (design #12 HKAttendant; spec: docs/specs/stage-2-attendant-rooms.md): a room attendant's
// rooms for the shift on the housekeeping phone, in the order the server works out. The room being
// cleaned sits on top with its timer and Done; every other room has Start; done rooms fold into
// one line. Opening a room (?room=) shows its checklist (room-view.tsx). Start, Done and DND go
// through the outbox, so they work with no connection and show at once.
import { useQuery } from '@tanstack/react-query'
import { isShiftRush, type MyRooms, type Property } from '@vento/shared'
import { AlertTriangle, BedDouble, CircleCheck, LogOut, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { lockDevice } from '@/lib/device-session'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { dismiss, useOutbox } from '@/offline/outbox'
import { RefusedFaults } from '../maintenance/fault-mark'
import { RoomCheckDue } from '../room-checks/due-banner'
import { floorsWords } from './board-model'
import {
  minutesSince,
  roomLine,
  type ShownShiftRoom,
  summaryOf,
  withQueued,
} from './my-rooms-model'
import { RoomView } from './room-view'
import { GuestMayBeIn, useNow } from './shift-parts'
import { finish, useShift } from './use-shift'

// Picks up rooms Grace assigns or moves during the shift.
const REFRESH_MS = 30_000

type Props = {
  room: string | undefined
  onRoom: (assignmentId: string | undefined) => void
}

export function MyRoomsPage(props: Props) {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('My rooms')
  if (me.isPending || !scope) return <ListSkeleton />
  if (!me.can('housekeeping.clean')) {
    return (
      <NoAccess
        what="My rooms"
        ask="It's for room attendants and housekeeping supervisors. Ask your GM if you need it."
      />
    )
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="My rooms" scope="pick" />
        <PickHotel title="Your rooms are per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelRooms
      key={scope.hotel.id}
      hotel={scope.hotel}
      memberId={me.data?.member.id}
      sharedDevice={Boolean(me.data?.device)}
      canReport={me.can('work_order.report')}
      canLog={me.can('lost_found.log')}
      canCheck={me.can('room_check.do')}
      {...props}
    />
  )
}

function HotelRooms({
  hotel,
  memberId,
  sharedDevice,
  canReport,
  canLog,
  canCheck,
  room,
  onRoom,
}: Props & {
  hotel: Property
  memberId: string | undefined
  sharedDevice: boolean
  canReport: boolean
  canLog: boolean
  canCheck: boolean
}) {
  const query = useQuery({
    ...orpc.housekeeping.myRooms.queryOptions({ input: { propertyId: hotel.id } }),
    refetchInterval: REFRESH_MS,
  })
  const outbox = useOutbox()
  const send = useShift(hotel.id, memberId)
  const [ending, setEnding] = useState(false)
  const rooms = useMemo(
    () => (query.data ? withQueued(query.data, outbox) : []),
    [query.data, outbox],
  )

  if (query.isPending) return <ListSkeleton />
  if (!query.data) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <PageHeader title="My rooms" />
        <div className="flex flex-col items-start gap-3 rounded-md border border-border bg-surface p-5">
          <p className="text-text-2">{problemMessage(query.error)}</p>
          <Button size="xl" onClick={() => query.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    )
  }
  const open = room ? rooms.find((r) => r.assignmentId === room) : undefined
  if (open) {
    return (
      <RoomView
        room={open}
        rooms={rooms}
        timeZone={query.data.hotel.timeZone}
        propertyId={hotel.id}
        memberId={canReport ? memberId : undefined}
        finder={canLog ? memberId : undefined}
        minibar={
          memberId && query.data.minibar?.canPost
            ? { data: query.data.minibar, memberId }
            : undefined
        }
        send={send}
        onRoom={onRoom}
      />
    )
  }
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <ShiftHeader data={query.data} rooms={rooms} onEnd={() => setEnding(true)} />
      {canCheck ? <RoomCheckDue propertyId={hotel.id} /> : null}
      <Refused memberId={memberId} />
      <RefusedFaults memberId={memberId} />
      {rooms.length === 0 ? (
        <EmptyState icon={BedDouble} tone="brand">
          No rooms for you today at {hotel.name}. Your supervisor assigns them on the board.
        </EmptyState>
      ) : (
        <RoomList rooms={rooms} timeZone={query.data.hotel.timeZone} send={send} onRoom={onRoom} />
      )}
      <EndShift
        open={ending}
        onClose={() => setEnding(false)}
        rooms={rooms}
        firstName={query.data.attendant.name.split(' ')[0] ?? ''}
        sharedDevice={sharedDevice}
      />
    </div>
  )
}

function ShiftHeader({
  data,
  rooms,
  onEnd,
}: {
  data: MyRooms
  rooms: readonly ShownShiftRoom[]
  onEnd: () => void
}) {
  const online = useOnline()
  const summary = summaryOf(rooms)
  const floors = [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b)
  const pct = (n: number) => (summary.total ? `${(n / summary.total) * 100}%` : '0%')
  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        title={`My rooms · ${summary.total}`}
        badge={
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-[12px] font-semibold',
              online ? 'bg-em-bg text-em' : 'bg-am-bg text-am',
            )}
          >
            {online ? 'Online' : 'Offline'}
          </span>
        }
        description={
          floors.length ? `${data.attendant.name} · ${floorsWords(floors)}` : data.attendant.name
        }
        actions={
          rooms.length ? (
            <Button size="xl" variant="default" onClick={onEnd}>
              End shift
            </Button>
          ) : null
        }
      />
      {rooms.length ? (
        <div className="flex flex-col gap-1.5">
          <div
            className="flex h-2 overflow-hidden rounded-full bg-surface-3"
            role="img"
            aria-label={`${summary.done} of ${summary.total} done`}
          >
            <i className="block h-full bg-em" style={{ width: pct(summary.done) }} />
            <i className="block h-full bg-bl" style={{ width: pct(summary.cleaning ? 1 : 0) }} />
          </div>
          <p className="num text-sm text-text-2">
            {summary.done} of {summary.total} done
            {summary.rush ? ` · ${summary.rush} rush` : ''}
            {summary.saved ? ` · ${summary.saved} saved on this device` : ''}
          </p>
        </div>
      ) : null}
    </div>
  )
}

// A Start, Done or DND the server refused (the room went to someone else meanwhile): said in its
// words, until the attendant has read it.
function Refused({ memberId }: { memberId: string | undefined }) {
  const refused = useOutbox().filter(
    (item) =>
      item.kind === 'housekeeping.progress' &&
      item.state === 'attention' &&
      item.memberId === memberId,
  )
  if (!refused.length) return null
  return (
    <ul className="flex flex-col gap-2">
      {refused.map((item) => (
        <li
          key={item.input.idempotencyKey}
          className="flex items-start gap-3 rounded-md bg-am-bg px-3.5 py-3 text-am"
        >
          <AlertTriangle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
          <span className="grow text-sm">{item.message ?? `${item.label}: not saved.`}</span>
          <button
            type="button"
            onClick={() => void dismiss(item.input.idempotencyKey)}
            className="-m-2 grid size-12 flex-none place-items-center rounded-sm hover:bg-surface/40"
            aria-label="Dismiss"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}

type Send = ReturnType<typeof useShift>

function RoomList({
  rooms,
  timeZone,
  send,
  onRoom,
}: {
  rooms: readonly ShownShiftRoom[]
  timeZone: string
  send: Send
  onRoom: (assignmentId: string | undefined) => void
}) {
  const [asking, setAsking] = useState<ShownShiftRoom>()
  const active = rooms.filter((r) => r.group !== 'done')
  const done = rooms.filter((r) => r.group === 'done')
  // Start on a room whose guest hasn't checked out asks first (walkthrough, What can go wrong).
  const start = (room: ShownShiftRoom) =>
    room.occupancy === 'due_out' ? setAsking(room) : void send(room, 'start')
  return (
    <>
      <ol className="flex flex-col gap-2.5" aria-label="Rooms to clean, in order">
        {active.map((room) =>
          room.group === 'cleaning' ? (
            <CleaningCard
              key={room.assignmentId}
              room={room}
              timeZone={timeZone}
              onOpen={() => onRoom(room.assignmentId)}
              onDone={() => void finish(send, room)}
            />
          ) : (
            <RoomRow
              key={room.assignmentId}
              room={room}
              timeZone={timeZone}
              onOpen={() => onRoom(room.assignmentId)}
              onStart={() => start(room)}
            />
          ),
        )}
      </ol>
      {active.length === 0 && done.length ? (
        <div className="flex items-center gap-3 rounded-md border border-em/30 bg-em-bg px-4 py-3.5 text-em">
          <CircleCheck className="size-5 flex-none" aria-hidden="true" />
          <span className="font-medium">
            All your rooms are done. Tap End shift when you leave.
          </span>
        </div>
      ) : null}
      {done.length ? (
        <section aria-label="Done" className="flex flex-col gap-1.5 px-1 pt-1">
          <h2 className="text-[11px] font-semibold tracking-[0.06em] text-text-3 uppercase">
            Done
          </h2>
          <div className="flex items-center justify-between gap-3">
            <span className="num min-w-0 truncate text-text-2">
              {done.map((r) => r.number).join(' · ')}
            </span>
            <span className="rounded-full bg-em-bg px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap text-em">
              {done.length} done
            </span>
          </div>
        </section>
      ) : null}
      <GuestMayBeIn
        room={asking}
        onClose={() => setAsking(undefined)}
        onStart={(room) => {
          setAsking(undefined)
          void send(room, 'start', { guestMayBeIn: true })
        }}
      />
    </>
  )
}

function Rush() {
  return <span className="text-[11px] font-bold tracking-[0.04em] text-ro uppercase">Rush</span>
}

function Saved() {
  return (
    <span className="rounded-full bg-am-bg px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-am">
      Saved on this device
    </span>
  )
}

function CleaningCard({
  room,
  timeZone,
  onOpen,
  onDone,
}: {
  room: ShownShiftRoom
  timeZone: string
  onOpen: () => void
  onDone: () => void
}) {
  const now = useNow()
  return (
    <li className="flex flex-col gap-2.5 rounded-lg border border-bl-dot bg-surface p-4 shadow-[0_0_0_3px_var(--bl-bg)]">
      <div className="flex items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <span className="num text-[26px] leading-none font-semibold">
            <span className="sr-only">Room </span>
            {room.number}
          </span>
          <span className="num rounded-full bg-bl-bg px-2 py-0.5 text-[12px] font-semibold text-bl">
            Cleaning{room.startedAt ? ` · ${minutesSince(room.startedAt, now)}` : ''}
          </span>
          {room.saved ? <Saved /> : null}
        </span>
        {isShiftRush(room) ? <Rush /> : null}
      </div>
      <span className="text-text-2">{roomLine(room, timeZone)}</span>
      <div className="grid grid-cols-2 gap-2">
        <Button size="xl" onClick={onOpen}>
          Open checklist
        </Button>
        <Button size="xl" variant="primary" onClick={onDone}>
          Done
          <span className="sr-only"> {room.number}</span>
        </Button>
      </div>
    </li>
  )
}

function RoomRow({
  room,
  timeZone,
  onOpen,
  onStart,
}: {
  room: ShownShiftRoom
  timeZone: string
  onOpen: () => void
  onStart: () => void
}) {
  return (
    <li className="flex items-center gap-2 rounded-lg border border-border bg-surface shadow-card">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-h-16 min-w-0 grow flex-col items-start gap-0.5 rounded-l-lg px-4 py-3 text-left hover:bg-surface-2"
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="num text-lg font-semibold">
            <span className="sr-only">Room </span>
            {room.number}
          </span>
          {isShiftRush(room) ? <Rush /> : null}
          {room.group === 'dnd' ? (
            <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11px] font-semibold text-text-2">
              DND
            </span>
          ) : null}
          {room.group === 'reclean' ? (
            <span className="rounded-full bg-ro-bg px-2 py-0.5 text-[11px] font-semibold text-ro">
              Sent back
            </span>
          ) : null}
          {room.saved ? <Saved /> : null}
        </span>
        <span className="text-sm text-text-2">{roomLine(room, timeZone)}</span>
      </button>
      <Button size="xl" className="mr-3 min-w-20" onClick={onStart}>
        {room.group === 'reclean' ? 'Start again' : 'Start'}
        <span className="sr-only"> {room.number}</span>
      </Button>
    </li>
  )
}

function EndShift({
  open,
  onClose,
  rooms,
  firstName,
  sharedDevice,
}: {
  open: boolean
  onClose: () => void
  rooms: readonly ShownShiftRoom[]
  firstName: string
  sharedDevice: boolean
}) {
  const summary = summaryOf(rooms)
  const waitingToSync = useOutbox().filter((item) => item.state === 'waiting').length
  const left = rooms.filter((r) => r.group !== 'done')
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="End shift"
      footer={
        <>
          <Button size="xl" onClick={onClose}>
            Keep working
          </Button>
          {sharedDevice ? (
            <Button size="xl" variant="primary" onClick={() => void lockDevice(firstName)}>
              <LogOut className="size-4" aria-hidden="true" />
              Sign out
            </Button>
          ) : (
            <Button
              size="xl"
              variant="primary"
              onClick={() => {
                onClose()
                toast.success(`Shift ended · ${summary.done} of ${summary.total} done`)
              }}
            >
              Done
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="num text-[28px] leading-tight font-semibold">
          {summary.done} of {summary.total} done
        </p>
        <p className="num text-text-2">
          {summary.inspected} inspected · {summary.waiting} waiting for inspection
        </p>
        {left.length ? (
          <p className="text-text-2">
            Not done: <span className="num">{left.map((r) => r.number).join(', ')}</span>. Tell your
            supervisor before you go.
          </p>
        ) : null}
        {waitingToSync ? (
          <p role="alert" className="rounded-md bg-am-bg px-3.5 py-3 text-sm text-am">
            {waitingToSync === 1 ? '1 change is' : `${waitingToSync} changes are`} still on this
            phone, waiting for a connection. They stay under your name and sync when you next sign
            in here.
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}

function ListSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3" aria-busy="true">
      <span className="sr-only" role="status">
        Loading your rooms
      </span>
      <span className="h-14 w-48 animate-pulse rounded-md bg-surface-2" aria-hidden="true" />
      <span className="h-2 w-full animate-pulse rounded-full bg-surface-2" aria-hidden="true" />
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className="h-16 animate-pulse rounded-lg bg-surface-2" aria-hidden="true" />
      ))}
    </div>
  )
}
