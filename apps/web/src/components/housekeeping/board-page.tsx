// The room status board (design #12 HKBoard; spec: docs/specs/stage-2-room-status-board.md): a
// hotel page. Every room by floor with its housekeeping status and front office state, chips that
// filter it, a room card with Mark clean / Mark dirty and History, and Select for marking many at
// once. Refreshes every 5 seconds; marks work offline through the outbox. Brick 2
// (stage-2-assign-rooms.md): Assign to in the selection bar, attendant names on tiles, the Unassigned
// chip and "Attendants on shift" beside the board. Brick 7 (stage-2-work-orders.md): a wrench on
// rooms with a work order not resolved yet, and Report a fault on the room card. Brick 8
// (stage-2-room-checks.md): "10:00 room check not done · floor 4" for supervisors and GMs.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  type AssignmentStatus,
  type Board,
  formatRateDate,
  lateWords,
  OOO_REASON_LABELS,
  type Property,
  type RoomStatus,
} from '@vento/shared'
import {
  AlertTriangle,
  BedDouble,
  Check,
  CheckSquare,
  ClipboardCheck,
  History,
  Sparkles,
  Undo2,
  UserRound,
  Wrench,
  X,
} from 'lucide-react'
import { lazy, Suspense, useMemo, useState } from 'react'
import { RoomHistory } from '@/components/rooms/room-history'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { type Anchor, anchorOf, Popover } from '@/components/tape-chart/popover'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { offlineSince, useOnline } from '@/offline/connection'
import { dismiss, useOutbox } from '@/offline/outbox'
import { FaultMark, RefusedFaults } from '../maintenance/fault-mark'
import { AssignControls } from './assign-controls'
import { AttendantsPanel } from './attendants-panel'
import {
  BOARD_FILTERS,
  type BoardFilter,
  boardLine,
  bulkTargets,
  counts,
  FILTER_EMPTY,
  FILTER_LABELS,
  floorsOf,
  isRush,
  matches,
  occupancyWords,
  type ShownRoom,
  STATUS_WORDS,
  shortName,
  type Tone,
  tileAttendant,
  toneOf,
  withOverlay,
} from './board-model'
import { useAssign } from './use-assign'
import { useBoardMarks } from './use-board-marks'

// TAPE_CHART_READERS in @vento/shared, written out so the menu loads without it.
const READERS = [
  'reservation.manage',
  'night_audit.run',
  'leakage.view',
  'room.status',
  'room.out_of_order',
] as const

const ReportSheet = lazy(() =>
  import('../maintenance/report-sheet').then((m) => ({ default: m.ReportSheet })),
)

// A change made anywhere shows within 5 seconds (room-attendant-shift.md, Targets).
const REFRESH_MS = 5_000

type Props = {
  filter: BoardFilter
  onFilter: (filter: BoardFilter) => void
  // ?attendant=: only this attendant's rooms (from the panel).
  attendant: string | undefined
  onAttendant: (attendantId: string | undefined) => void
}

export function BoardPage(props: Props) {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('Housekeeping')
  if (me.isPending || !scope) return <BoardSkeleton />
  if (!READERS.some((permission) => me.can(permission))) {
    return <NoAccess what="the room status board" ask="Ask your GM if you need it." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Housekeeping" scope="pick" />
        <PickHotel title="Room status is per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelBoard
      key={scope.hotel.id}
      hotel={scope.hotel}
      memberId={me.data?.member.id}
      canAudit={me.can('audit.view')}
      canManagePeople={me.can('setup.manage')}
      canReport={me.can('work_order.report')}
      {...props}
    />
  )
}

type Open =
  | { kind: 'room'; roomId: string; anchor: Anchor }
  | { kind: 'history'; room: ShownRoom }
  | { kind: 'report'; room: ShownRoom }

function HotelBoard({
  hotel,
  memberId,
  canAudit,
  canManagePeople,
  canReport,
  filter,
  onFilter,
  attendant,
  onAttendant,
}: Props & {
  hotel: Property
  memberId: string | undefined
  canAudit: boolean
  canManagePeople: boolean
  canReport: boolean
}) {
  const online = useOnline()
  const outbox = useOutbox()
  const query = useQuery({
    ...orpc.housekeeping.board.queryOptions({ input: { propertyId: hotel.id } }),
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
    placeholderData: (previous) => (previous?.hotel.id === hotel.id ? previous : undefined),
  })
  const { mark } = useBoardMarks(hotel.id, memberId)
  const { assign } = useAssign(hotel.id)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<Open | null>(null)
  const [busy, setBusy] = useState(false)

  // Rooms marked on this device and not yet synced show their new status, "Saved on this device".
  const overlay = useMemo(() => {
    const map = new Map<string, RoomStatus>()
    for (const item of outbox) {
      if (item.kind !== 'rooms.setStatus' || item.state !== 'waiting') continue
      if (item.input.propertyId !== hotel.id) continue
      map.set(item.input.roomId, item.input.status as RoomStatus)
    }
    return map
  }, [outbox, hotel.id])
  // Only the signed-in person's: someone else's change on a shared device stays theirs.
  const attention = outbox.filter(
    (item) =>
      item.memberId === memberId &&
      item.kind === 'rooms.setStatus' &&
      item.state === 'attention' &&
      item.input.propertyId === hotel.id,
  )
  const data = query.data
  const rooms = useMemo(() => (data ? withOverlay(data.rooms, overlay) : []), [data, overlay])
  const tally = useMemo(() => counts(rooms), [rooms])
  // An attendant who isn't on the board (a stale link) narrows nothing.
  const narrowedTo = data?.attendants.find((a) => a.id === attendant)
  const shown = useMemo(
    () =>
      rooms.filter(
        (r) => matches(r, filter) && (!narrowedTo || r.assignment?.attendantId === narrowedTo.id),
      ),
    [rooms, filter, narrowedTo],
  )
  const floors = useMemo(() => floorsOf(shown), [shown])
  const { toClean, toDirty } = bulkTargets(rooms, selected)
  const canMark = Boolean(data?.can.status && memberId)
  const canAssign = Boolean(data?.can.assign)

  const header = (
    <PageHeader
      title="Housekeeping"
      description={data ? boardLine(data) : undefined}
      actions={
        canMark || canAssign ? (
          <Button
            className="max-lg:h-11"
            aria-pressed={selecting}
            onClick={() => {
              setSelecting(!selecting)
              setSelected(new Set())
            }}
          >
            {selecting ? (
              <X className="size-4" aria-hidden="true" />
            ) : (
              <CheckSquare className="size-4" aria-hidden="true" />
            )}
            {selecting ? 'Done selecting' : 'Select rooms'}
          </Button>
        ) : undefined
      }
    />
  )
  if (query.isPending) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <BoardSkeleton />
      </div>
    )
  }
  if (!data) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <EmptyState
          icon={AlertTriangle}
          action={
            <Button
              className="max-lg:h-11"
              onClick={() => query.refetch()}
              loading={query.isFetching}
            >
              Try again
            </Button>
          }
        >
          {query.error ? problemMessage(query.error) : "The board didn't load. Try again."}
        </EmptyState>
      </div>
    )
  }
  if (data.rooms.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <EmptyState
          icon={BedDouble}
          tone="brand"
          action={
            data.can.setUpRooms ? (
              <Link
                to="/rates/rooms"
                className="inline-flex h-11 items-center rounded-sm border border-pri bg-pri px-4 font-medium text-white hover:bg-pri-hover lg:h-9"
              >
                Set up rooms
              </Link>
            ) : undefined
          }
        >
          No rooms at {hotel.name} yet. Rooms are set up in Rates & channels.
        </EmptyState>
      </div>
    )
  }

  const toggle = (roomId: string) =>
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(roomId)) next.delete(roomId)
      else next.add(roomId)
      return next
    })
  const markMany = async (targets: ShownRoom[], status: 'clean' | 'dirty') => {
    setBusy(true)
    try {
      await mark(targets, status)
      setSelected(new Set())
    } finally {
      setBusy(false)
    }
  }
  const openRoom = open?.kind === 'room' ? rooms.find((r) => r.id === open.roomId) : undefined
  const picked = rooms.filter((r) => selected.has(r.id))

  return (
    <div className="flex flex-col gap-4">
      <BoardOffline savedAt={query.dataUpdatedAt} />
      {header}
      {attention.length ? (
        <ul aria-label="Changes that need a look" className="flex flex-col gap-1.5">
          {attention.map((item) => (
            <li
              key={item.input.idempotencyKey}
              className="flex flex-wrap items-center gap-2 rounded-md border border-am-dot/40 bg-am-bg px-3 py-2 text-sm text-am"
            >
              <span className="grow">{item.message}</span>
              <Button
                size="sm"
                className="max-lg:h-11"
                onClick={() => void dismiss(item.input.idempotencyKey)}
              >
                OK
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <RefusedFaults memberId={memberId} />
      {data.lateChecks.length ? (
        // Brick 8: a room check not done 30 minutes after its time, for supervisors and GMs.
        <ul aria-label="Room checks not done" className="flex flex-col gap-1.5">
          {data.lateChecks.map((late) => (
            <li
              key={late.floor}
              className="flex items-center gap-2 rounded-md border border-am-dot/40 bg-am-bg px-3 py-2 text-sm text-am"
            >
              <AlertTriangle className="size-4 flex-none" aria-hidden="true" />
              {lateWords(late.time, late.floor)}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="sr-only">Show rooms</legend>
          {BOARD_FILTERS.map((f) => {
            const active = filter === f
            return (
              <button
                key={f}
                type="button"
                aria-pressed={active}
                onClick={() => onFilter(f)}
                className={cn(
                  'inline-flex h-11 items-center gap-1.5 rounded-full border px-3 text-sm font-medium lg:h-8',
                  active
                    ? 'border-pri bg-pri-soft text-pri-ink'
                    : 'border-border-strong bg-surface text-text-2 hover:bg-surface-2',
                  f === 'rush' && tally.rush > 0 && !active && 'text-ro',
                )}
              >
                {FILTER_LABELS[f]}
                <span className={cn('num', active ? 'text-pri-ink' : 'text-text-3')}>
                  {tally[f]}
                </span>
              </button>
            )
          })}
        </fieldset>
        <Legend />
      </div>

      {selecting ? (
        <section
          aria-label="Selected rooms"
          className="sticky top-2 z-20 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-pri-line bg-pri-soft px-3.5 py-2.5 shadow-card"
        >
          <span aria-live="polite" className="font-semibold text-pri-ink">
            {picked.length === 1 ? '1 room selected' : `${picked.length} rooms selected`}
          </span>
          {picked.length ? (
            <span className="num min-w-0 truncate text-sm text-text-2 max-sm:basis-full">
              {picked.map((r) => r.number).join(' · ')}
            </span>
          ) : (
            <span className="text-sm text-text-2">Tap rooms to select them.</span>
          )}
          <span className="grow max-sm:hidden" />
          <Button
            size="sm"
            className="max-lg:h-11"
            disabled={!shown.length}
            onClick={() => setSelected(new Set(shown.map((r) => r.id)))}
          >
            Select all shown
          </Button>
          {canMark ? (
            <>
              <Button
                size="sm"
                variant={canAssign ? 'default' : 'primary'}
                className="max-lg:h-11"
                disabled={!toClean.length || busy}
                loading={busy}
                onClick={() => void markMany(toClean, 'clean')}
              >
                <Sparkles className="size-4" aria-hidden="true" />
                Mark {toClean.length || ''} clean
              </Button>
              <Button
                size="sm"
                className="max-lg:h-11"
                disabled={!toDirty.length || busy}
                onClick={() => void markMany(toDirty, 'dirty')}
              >
                <Undo2 className="size-4" aria-hidden="true" />
                Mark {toDirty.length || ''} dirty
              </Button>
            </>
          ) : null}
          {picked.length ? (
            <Button
              size="sm"
              variant="ghost"
              className="max-lg:h-11"
              onClick={() => setSelected(new Set())}
            >
              Clear
            </Button>
          ) : null}
          {canAssign && picked.length ? (
            <AssignControls
              board={data}
              rooms={rooms}
              selected={selected}
              onAssign={async (roomIds, attendantId) => {
                const saved = await assign(roomIds, attendantId)
                if (saved) setSelected(new Set())
                return saved
              }}
            />
          ) : null}
        </section>
      ) : null}

      {narrowedTo ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-text-2">
          <span>
            Showing <span className="font-semibold text-text">{narrowedTo.name}</span>'s rooms.
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="max-lg:h-11"
            onClick={() => onAttendant(undefined)}
          >
            Show everyone's
          </Button>
        </p>
      ) : null}

      <div className="flex flex-col gap-4 xl:grid xl:grid-cols-[minmax(0,1fr)_300px] xl:items-start">
        {shown.length === 0 ? (
          <EmptyState
            icon={Sparkles}
            tone="brand"
            action={
              <Button
                className="max-lg:h-11"
                onClick={() => {
                  onAttendant(undefined)
                  onFilter('all')
                }}
              >
                Show all rooms
              </Button>
            }
          >
            {narrowedTo && filter === 'all'
              ? `${narrowedTo.name} has no rooms this shift.`
              : `${FILTER_EMPTY[filter]} at ${hotel.name} right now.`}
          </EmptyState>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
            {floors.map((f) => (
              <section
                key={f.floor}
                aria-labelledby={`floor-${f.floor}`}
                className="border-b border-border px-3 py-3.5 last:border-b-0 sm:px-4"
              >
                <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3">
                  <h2 id={`floor-${f.floor}`} className="font-semibold">
                    {f.name}
                  </h2>
                  <span className="num text-sm text-text-3">{f.summary}</span>
                </div>
                <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6 min-[1760px]:grid-cols-8">
                  {f.rooms.map((room) => (
                    <li key={room.id} className="min-w-0">
                      <RoomTile
                        room={room}
                        timeZone={data.hotel.timeZone}
                        businessDate={data.hotel.businessDate}
                        selecting={selecting}
                        picked={selected.has(room.id)}
                        onClick={(event) => {
                          if (selecting) toggle(room.id)
                          else
                            setOpen({
                              kind: 'room',
                              roomId: room.id,
                              anchor: anchorOf(event.currentTarget),
                            })
                        }}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        <div className="xl:sticky xl:top-2">
          <AttendantsPanel
            board={data}
            active={narrowedTo?.id}
            canManagePeople={canManagePeople}
            onPick={onAttendant}
          />
        </div>
      </div>

      {open?.kind === 'room' && openRoom ? (
        <RoomCard
          room={openRoom}
          board={data}
          anchor={open.anchor}
          canMark={canMark}
          canAudit={canAudit && online}
          onClose={() => setOpen(null)}
          onMark={(status) => {
            setOpen(null)
            void mark([openRoom], status)
          }}
          onHistory={() => setOpen({ kind: 'history', room: openRoom })}
          onReport={
            canReport && memberId ? () => setOpen({ kind: 'report', room: openRoom }) : undefined
          }
        />
      ) : null}
      {open?.kind === 'report' && memberId ? (
        <Suspense fallback={null}>
          <ReportSheet
            propertyId={hotel.id}
            memberId={memberId}
            room={{ id: open.room.id, number: open.room.number }}
            onClose={() => setOpen(null)}
          />
        </Suspense>
      ) : null}
      {open?.kind === 'history' ? (
        <RoomHistory
          roomId={open.room.id}
          title={`Room ${open.room.number}`}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  )
}

const ASSIGNMENT_WORDS: Record<AssignmentStatus, string> = {
  pending: 'not started',
  in_progress: 'in progress',
  done: 'done, waiting for inspection',
  inspected: 'inspected',
  reclean: 'sent back by inspection, to clean again',
}

const TONE: Record<Tone, string> = {
  em: 'bg-em-bg border-transparent',
  am: 'bg-am-bg border-transparent',
  ro: 'bg-ro-bg border-transparent',
}
const TONE_TEXT: Record<Tone, string> = { em: 'text-em', am: 'text-am', ro: 'text-ro' }

// 06:52 today, or the date when it was set before the business date.
// "in progress since 07:05", "do not disturb since 09:40", "done, waiting for inspection".
function assignmentWords(
  assignment: NonNullable<ShownRoom['assignment']>,
  hotel: { timeZone: string; businessDate: string },
) {
  const at = (iso: string) => whenSet(iso, hotel.timeZone, hotel.businessDate)
  if (assignment.status === 'pending' && assignment.dndAt) {
    return `do not disturb since ${at(assignment.dndAt)}`
  }
  if (assignment.status === 'in_progress' && assignment.startedAt) {
    return `in progress since ${at(assignment.startedAt)}`
  }
  return ASSIGNMENT_WORDS[assignment.status]
}

function whenSet(iso: string, timeZone: string, businessDate: string) {
  const at = new Date(iso)
  const day = new Intl.DateTimeFormat('en-CA', { timeZone }).format(at)
  if (day < businessDate) return formatRateDate(day, false)
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    at,
  )
}

function RoomTile({
  room,
  timeZone,
  businessDate,
  selecting,
  picked,
  onClick,
}: {
  room: ShownRoom
  timeZone: string
  businessDate: string
  selecting: boolean
  picked: boolean
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  const tone = toneOf(room)
  const rush = isRush(room)
  const status = room.outOfOrder ? 'Out of order' : STATUS_WORDS[room.status]
  const occupancy = occupancyWords(room)
  // Whose room it is this shift; otherwise who set the status and when (as before assignments).
  const attendant = room.pending ? null : room.assignment
  const who = room.pending
    ? 'Saved on this device'
    : room.assignment
      ? tileAttendant(room.assignment)
      : room.statusBy
        ? `${shortName(room.statusBy)}${room.statusAt ? ` · ${whenSet(room.statusAt, timeZone, businessDate)}` : ''}`
        : null
  // The visible text is the name ("Room 502, Dirty, Vacant · arrival, Rush, Chiamaka E. · 06:40"):
  // hidden commas keep it readable for screen readers.
  // Inline and zero-sized: an absolutely placed sr-only span would add a space before the comma.
  const comma = <span className="text-[0px]">,</span>
  return (
    <button
      type="button"
      aria-pressed={selecting ? picked : undefined}
      aria-haspopup={selecting ? undefined : 'dialog'}
      onClick={onClick}
      className={cn(
        'relative flex min-h-[88px] w-full min-w-0 flex-col gap-0.5 rounded-[10px] border px-2.5 py-2 text-left transition-shadow hover:shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        TONE[tone],
        room.pending && 'border-dashed border-text-3',
        picked && 'ring-2 ring-brand',
      )}
    >
      <span className="flex items-center gap-1.5">
        {selecting ? (
          <span
            aria-hidden="true"
            className={cn(
              'grid size-4 place-items-center rounded-[4px] border',
              picked ? 'border-brand bg-brand text-white' : 'border-border-strong bg-surface',
            )}
          >
            {picked ? <Check className="size-3" strokeWidth={3} /> : null}
          </span>
        ) : null}
        <span className="num text-[15px] font-semibold text-text">
          <span className="sr-only">Room </span>
          {room.number}
          {comma}
        </span>
      </span>
      <span className={cn('text-[11px] font-semibold', TONE_TEXT[tone])}>
        {status}
        {comma}
      </span>
      <span className="truncate text-[12px] text-text-2">
        {occupancy}
        {rush || who || room.fault ? comma : null}
      </span>
      {rush ? (
        <span className="absolute top-1.5 right-2 text-[10px] font-bold text-ro uppercase">
          Rush
          {who || room.fault ? comma : null}
        </span>
      ) : null}
      {attendant ? (
        <span className="flex min-w-0 items-center gap-1 text-[11px] font-medium text-text-2">
          <UserRound className="size-3 flex-none" aria-hidden="true" />
          <span className="truncate">
            <span className="sr-only">Attendant </span>
            {who}
            {room.fault ? comma : null}
          </span>
        </span>
      ) : who ? (
        <span className="num truncate text-[11px] text-text-3">
          {who}
          {room.fault ? comma : null}
        </span>
      ) : null}
      {room.fault ? <FaultMark fault={room.fault} className="absolute right-2 bottom-0.5" /> : null}
    </button>
  )
}

function RoomCard({
  room,
  board,
  anchor,
  canMark,
  canAudit,
  onClose,
  onMark,
  onHistory,
  onReport,
}: {
  room: ShownRoom
  board: Board
  anchor: Anchor
  canMark: boolean
  canAudit: boolean
  onClose: () => void
  onMark: (status: 'clean' | 'dirty') => void
  onHistory: () => void
  onReport: (() => void) | undefined
}) {
  const tone = toneOf(room)
  const item =
    'flex min-h-11 w-full items-center gap-2.5 rounded-sm px-2.5 text-left font-medium hover:bg-surface-2 lg:min-h-9'
  const reason = room.outOfOrder
    ? room.outOfOrder.reason === 'other'
      ? (room.outOfOrder.reasonText ?? 'Other')
      : OOO_REASON_LABELS[room.outOfOrder.reason]
    : null
  return (
    <Popover
      anchor={anchor}
      label={`Room ${room.number}`}
      onClose={onClose}
      className="w-[300px] gap-2"
    >
      <div className="flex flex-col gap-1 px-1">
        <div className="flex items-center justify-between gap-2">
          <span className="num text-md font-semibold">Room {room.number}</span>
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-[12px] font-semibold',
              tone === 'ro'
                ? 'bg-ro-bg text-ro'
                : tone === 'am'
                  ? 'bg-am-bg text-am'
                  : 'bg-em-bg text-em',
            )}
          >
            {STATUS_WORDS[room.status]}
          </span>
        </div>
        <span className="text-sm text-text-2">
          {room.roomTypeName}
          {room.outOfOrder ? '' : ` · ${occupancyWords(room)}`}
        </span>
        {reason && room.outOfOrder ? (
          <span className="num rounded-sm bg-ro-bg px-2 py-1.5 text-sm text-ro">
            Out of order ({reason}) · back in service{' '}
            {formatRateDate(room.outOfOrder.backInService, false)}
          </span>
        ) : null}
        {room.fault ? (
          <span className="flex items-start gap-1.5 rounded-sm bg-am-bg px-2 py-1.5 text-sm text-am">
            <Wrench className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
            <span>
              <span className="num">{room.fault.number}</span> · {room.fault.title}
              {room.fault.more ? ` · and ${room.fault.more} more` : ''}
            </span>
          </span>
        ) : null}
        <span className="flex items-center gap-1.5 text-sm text-text-2">
          <UserRound className="size-3.5 flex-none text-text-3" aria-hidden="true" />
          {room.assignment
            ? `${room.assignment.attendantName} · ${assignmentWords(room.assignment, board.hotel)}`
            : 'No attendant this shift'}
        </span>
        <span className="num text-sm text-text-3">
          {room.pending
            ? 'Saved on this device · will sync'
            : room.statusBy
              ? `${STATUS_WORDS[room.status]} · ${room.statusBy}${room.statusAt ? ` · ${whenSet(room.statusAt, board.hotel.timeZone, board.hotel.businessDate)}` : ''}`
              : 'No change recorded yet'}
        </span>
      </div>
      <div className="flex flex-col border-t border-border pt-1.5">
        {board.can.inspect && room.assignment?.status === 'done' ? (
          <Link
            to="/inspections"
            search={{ room: room.assignment.id }}
            className={item}
            data-autofocus
          >
            <ClipboardCheck className="size-4 text-pri" aria-hidden="true" />
            Inspect
          </Link>
        ) : null}
        {canMark ? (
          room.status === 'dirty' ? (
            <button type="button" className={item} data-autofocus onClick={() => onMark('clean')}>
              <Sparkles className="size-4 text-em" aria-hidden="true" />
              Mark clean
            </button>
          ) : (
            <button type="button" className={item} data-autofocus onClick={() => onMark('dirty')}>
              <Undo2 className="size-4 text-am" aria-hidden="true" />
              Mark dirty
            </button>
          )
        ) : null}
        {onReport ? (
          <button type="button" className={item} onClick={onReport}>
            <Wrench className="size-4 text-text-3" aria-hidden="true" />
            Report a fault
          </button>
        ) : null}
        {canAudit ? (
          <button type="button" className={item} onClick={onHistory}>
            <History className="size-4 text-text-3" aria-hidden="true" />
            History
          </button>
        ) : null}
      </div>
    </Popover>
  )
}

function Legend() {
  const swatch = (bg: string, dot: string) => (
    <i aria-hidden="true" className={cn('inline-block size-3 rounded-[3px] border', bg, dot)} />
  )
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-text-2">
      <span className="inline-flex items-center gap-1.5">
        {swatch('bg-em-bg', 'border-em-dot')}Clean / inspected
      </span>
      <span className="inline-flex items-center gap-1.5">
        {swatch('bg-am-bg', 'border-am-dot')}Dirty
      </span>
      <span className="inline-flex items-center gap-1.5">
        {swatch('bg-ro-bg', 'border-ro-dot')}Out of order
      </span>
    </p>
  )
}

function BoardOffline({ savedAt }: { savedAt: number }) {
  const online = useOnline()
  if (online) return null
  const since = offlineSince()
  const clock = (at: number) =>
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(at)
  return (
    <div role="status" className="rounded-lg border border-border bg-am-bg px-4 py-2.5 text-am">
      <span className="font-semibold">{since ? `Offline since ${clock(since)}.` : 'Offline.'}</span>{' '}
      {savedAt ? `Last updated ${clock(savedAt)}. ` : ''}Mark clean and Mark dirty still work and
      sync when you're back; History needs a connection.
    </div>
  )
}

function BoardSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading the room status board"
      className="flex flex-col gap-4"
    >
      <div className="flex flex-wrap gap-1.5">
        {Array.from({ length: 6 }, (_, i) => `c${i}`).map((key) => (
          <span key={key} className="h-11 w-24 animate-pulse rounded-full bg-surface-2 lg:h-8" />
        ))}
      </div>
      <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
        {Array.from({ length: 3 }, (_, i) => `f${i}`).map((key) => (
          <div key={key} className="border-b border-border px-4 py-3.5 last:border-b-0">
            <span className="mb-2.5 block h-5 w-28 animate-pulse rounded-sm bg-surface-2" />
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6 min-[1760px]:grid-cols-8">
              {Array.from({ length: 12 }, (_, j) => `${key}r${j}`).map((cell) => (
                <span key={cell} className="h-[88px] animate-pulse rounded-[10px] bg-surface-2" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
