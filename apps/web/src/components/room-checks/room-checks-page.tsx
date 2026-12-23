// Room checks (design #39 RoomChecksPhone, HKRoomCheck; spec: docs/specs/stage-2-room-checks.md): the
// floors due at the current check time, and a floor's check: every room as a row with Occupied and
// Vacant (48 px), no system status ("Knock, look, and mark what you see."), Submit once every room is
// marked. It always goes through the outbox with the phone's time (plan ⚑ 7): sent now with "Room
// check sent · 14 rooms · 1 difference", or saved on the phone until the connection is back.
import { useQuery } from '@tanstack/react-query'
import {
  CHECK_SAVED_OFFLINE,
  clockAt,
  type DueChecks,
  dueWords,
  newId,
  ROOM_MARK_LABELS,
  ROOM_MARKS,
  type RoomMark,
  submitWords,
} from '@vento/shared'
import { ChevronLeft, ClipboardCheck, RotateCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { isOnline, useOnline } from '@/offline/connection'
import { enqueue, flush, useOutbox } from '@/offline/outbox'
import { toastSavedOffline } from '@/offline/saved-toast'
import { floorsOf, leftOf, type Marks, type ShownFloor, timesWords, toDo } from './model'

// Picks up a check sent from another phone, and the next check time starting.
const REFRESH_MS = 60_000

type Props = { floor: number | undefined; onFloor: (floor: number | undefined) => void }

export function RoomChecksPage(props: Props) {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('Room checks')
  if (me.isPending || !scope) return <Skeleton />
  if (!me.can('room_check.do')) {
    return (
      <NoAccess
        what="room checks"
        ask="They're for room attendants and housekeeping supervisors. Ask your GM if you need them."
      />
    )
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Room checks" scope="pick" />
        <PickHotel title="Room checks are per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelChecks
      key={scope.hotel.id}
      propertyId={scope.hotel.id}
      memberId={me.data?.member.id}
      {...props}
    />
  )
}

function HotelChecks({
  propertyId,
  memberId,
  floor,
  onFloor,
}: Props & { propertyId: string; memberId: string | undefined }) {
  const query = useQuery({
    ...orpc.roomChecks.due.queryOptions({ input: { propertyId } }),
    refetchInterval: REFRESH_MS,
  })
  const outbox = useOutbox()
  const floors = useMemo(
    () => (query.data ? floorsOf(query.data, outbox) : []),
    [query.data, outbox],
  )
  if (query.isPending) return <Skeleton />
  if (!query.data) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <PageHeader title="Room checks" />
        <EmptyState
          icon={RotateCw}
          action={
            <Button size="xl" onClick={() => void query.refetch()}>
              Try again
            </Button>
          }
        >
          {problemMessage(query.error)}
        </EmptyState>
      </div>
    )
  }
  const open = floors.find((f) => f.floor === floor && (f.state === 'due' || f.state === 'late'))
  if (open && query.data.slot && memberId) {
    return (
      <FloorCheck
        data={query.data}
        floor={open}
        memberId={memberId}
        onBack={() => onFloor(undefined)}
      />
    )
  }
  return <FloorList data={query.data} floors={floors} onFloor={onFloor} />
}

function FloorList({
  data,
  floors,
  onFloor,
}: {
  data: DueChecks
  floors: readonly ShownFloor[]
  onFloor: (floor: number) => void
}) {
  const online = useOnline()
  const due = toDo(floors).length
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <PageHeader
        title={due ? `Room checks · ${due}` : 'Room checks'}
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
        description={`${data.hotel.name} · checks at ${timesWords(data.times)}`}
      />
      {!data.slot ? (
        <EmptyState icon={ClipboardCheck} tone="brand">
          No room check due yet. The first today is at {data.times[0]}.
        </EmptyState>
      ) : floors.length === 0 ? (
        <EmptyState icon={ClipboardCheck} tone="brand">
          No room check due for you. You check the floors of your rooms, once rooms are assigned to
          you.
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-2.5" aria-label={`${data.slot.time} room checks`}>
          {floors.map((f) => (
            <li
              key={f.floor}
              className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface px-4 py-3 shadow-card"
            >
              <span className="flex min-w-0 grow flex-col">
                <span className="font-semibold">
                  {f.state === 'due' || f.state === 'late'
                    ? dueWords(f.floor)
                    : `Room check · floor ${f.floor}`}
                </span>
                <span className="num text-sm text-text-2">
                  {data.slot?.time} · {f.rooms.length === 1 ? '1 room' : `${f.rooms.length} rooms`}
                  {f.state === 'late' ? ' · late' : ''}
                </span>
                {f.state === 'sent' && f.sent ? (
                  <span className="num text-sm text-em">
                    Sent {clockAt(f.sent.at, data.hotel.timeZone)} · {f.sent.byName}
                  </span>
                ) : null}
                {f.state === 'saved' ? (
                  <span className="text-sm text-am">{CHECK_SAVED_OFFLINE}</span>
                ) : null}
              </span>
              {f.state === 'due' || f.state === 'late' ? (
                <Button size="xl" variant="primary" onClick={() => onFloor(f.floor)}>
                  Check floor {f.floor}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function FloorCheck({
  data,
  floor,
  memberId,
  onBack,
}: {
  data: DueChecks
  floor: ShownFloor
  memberId: string
  onBack: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [marks, setMarks] = useState<Marks>({})
  const [sending, setSending] = useState(false)
  useEffect(() => {
    heading.current?.focus()
    window.scrollTo({ top: 0 })
  }, [])
  const slot = data.slot
  if (!slot) return null
  const left = leftOf(floor.rooms, marks)
  const marked = floor.rooms.length - left

  const submit = async () => {
    if (left > 0 || sending) return
    setSending(true)
    try {
      await enqueue({
        kind: 'roomChecks.submit',
        input: {
          idempotencyKey: newId(),
          propertyId: data.hotel.id,
          floor: floor.floor,
          date: slot.date,
          time: slot.time,
          checkedAt: new Date().toISOString(),
          marks: floor.rooms.map((room) => ({
            roomId: room.id,
            found: marks[room.id] ?? 'vacant',
          })),
        },
        memberId,
        label: `Room check · floor ${floor.floor} · ${slot.time}`,
      })
    } finally {
      setSending(false)
    }
    // Online, the outbox's answer says "Room check sent · 14 rooms · 1 difference".
    if (!isOnline()) toastSavedOffline(CHECK_SAVED_OFFLINE)
    void flush()
    onBack()
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 pb-24">
      <header className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          className="size-12 lg:size-12"
          aria-label="Back to room checks"
          onClick={onBack}
        >
          <ChevronLeft className="size-5" aria-hidden="true" />
        </Button>
        <div className="flex min-w-0 grow flex-col">
          <h1
            ref={heading}
            tabIndex={-1}
            className="num text-[22px] leading-tight font-semibold focus:outline-none"
          >
            Room check · floor {floor.floor} · {slot.time}
          </h1>
          <span className="num text-sm text-text-2">
            {marked} of {floor.rooms.length}
          </span>
        </div>
      </header>
      <p className="rounded-md border border-border bg-surface px-4 py-3 text-text-2">
        Knock, look, and mark what you see.
      </p>
      <ul
        aria-label={`Rooms on floor ${floor.floor}`}
        className="overflow-hidden rounded-lg border border-border bg-surface shadow-card"
      >
        {floor.rooms.map((room) => (
          <li
            key={room.id}
            className="flex items-center gap-3 border-b border-border px-4 py-2.5 last:border-0"
          >
            <MarkRow
              number={room.number}
              value={marks[room.id]}
              onChange={(mark) => setMarks((now) => ({ ...now, [room.id]: mark }))}
            />
          </li>
        ))}
      </ul>
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface px-4 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] lg:sticky lg:-mx-8 lg:px-8">
        <div className="mx-auto flex max-w-xl gap-2">
          <Button
            size="xl"
            variant="primary"
            className="h-14 grow text-[16px]"
            disabled={left > 0}
            loading={sending}
            onClick={() => void submit()}
          >
            {submitWords(left)}
          </Button>
        </div>
      </div>
    </div>
  )
}

// One room: its number and two joined choices, real radios so arrows and screen readers work.
function MarkRow({
  number,
  value,
  onChange,
}: {
  number: string
  value: RoomMark | undefined
  onChange: (mark: RoomMark) => void
}) {
  return (
    <fieldset className="flex min-w-0 grow items-center gap-3">
      <legend className="sr-only">Room {number}</legend>
      <span aria-hidden="true" className="num w-14 flex-none text-[18px] font-semibold">
        {number}
      </span>
      <div className="grid grow grid-cols-2 gap-1 rounded-sm border border-input bg-surface-2 p-0.5">
        {ROOM_MARKS.map((mark) => (
          <label
            key={mark}
            className={cn(
              'relative flex h-12 cursor-pointer items-center justify-center rounded-[6px] font-medium text-text-2',
              'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
              value === mark && 'bg-pri-soft text-pri-ink shadow-card ring-1 ring-pri-line',
            )}
          >
            <input
              type="radio"
              name={`room-${number}`}
              className="absolute inset-0 cursor-pointer opacity-0"
              checked={value === mark}
              onChange={() => onChange(mark)}
            />
            {ROOM_MARK_LABELS[mark]}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function Skeleton() {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4" aria-busy="true">
      <span className="sr-only">Loading room checks</span>
      <div className="h-8 w-48 animate-pulse rounded-sm bg-surface-3" />
      {[0, 1].map((i) => (
        <div key={i} className="h-20 animate-pulse rounded-lg bg-surface-3" />
      ))}
    </div>
  )
}
