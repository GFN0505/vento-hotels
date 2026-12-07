// The room attendant's Home (spec: docs/specs/stage-2-housekeeping-homes.md): which room next? Her
// rooms are My rooms' own read, with the Start, Done and DND still on the phone laid over them by the
// same rules (my-rooms-model.ts), so the ring and Next room match My rooms online or not. Phone
// first: one column, 48px targets. Lazy-loaded with Home.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { isShiftRush } from '@vento/shared'
import { ArrowRight, CloudUpload } from 'lucide-react'
import { useMemo } from 'react'
import {
  cleanKind,
  type ShownShiftRoom,
  summaryOf,
  withQueued,
} from '@/components/housekeeping/my-rooms-model'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { useOutbox } from '@/offline/outbox'
import { basisOf, plural } from './figures-model'

type Props = { heading: string; propertyId: string }

const LINK =
  'inline-flex h-12 items-center justify-center gap-2 rounded-md bg-pri px-5 text-[15px] font-medium text-white transition-colors hover:bg-pri-hover'

export function AttendantHome({ heading, propertyId }: Props) {
  const query = useQuery(orpc.housekeeping.myRooms.queryOptions({ input: { propertyId } }))
  const outbox = useOutbox()
  const rooms = useMemo(
    () => (query.data ? withQueued(query.data, outbox) : null),
    [query.data, outbox],
  )
  const data = query.data
  return (
    <section aria-labelledby="figures-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="figures-heading" className="text-lg font-semibold tracking-[-0.01em]">
          {heading}
        </h2>
        {data ? (
          <p className="text-[13px] text-text-2">
            {basisOf({ hotel: data.hotel, asOf: new Date(query.dataUpdatedAt).toISOString() })}
          </p>
        ) : null}
      </div>
      {rooms ? (
        <Shift rooms={rooms} />
      ) : query.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-5 shadow-card"
        >
          <p className="text-sm text-text-2">We couldn't load your rooms.</p>
          <button type="button" className={LINK} onClick={() => void query.refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <div
          aria-busy="true"
          className="h-[140px] animate-pulse rounded-lg border border-border bg-surface-2"
        />
      )}
    </section>
  )
}

function Shift({ rooms }: { rooms: ShownShiftRoom[] }) {
  const summary = summaryOf(rooms)
  const next = rooms.find((room) => room.group !== 'done')
  const rest = rooms.filter((room) => room.group !== 'done' && room !== next)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4 shadow-card sm:flex-row sm:items-center sm:p-5">
        {summary.total > 0 ? <Ring done={summary.done} of={summary.total} /> : null}
        {summary.total === 0 ? (
          <p className="text-sm text-text-2">
            No rooms assigned yet. Your supervisor assigns them at the start of the shift.
          </p>
        ) : next ? (
          <NextRoom room={next} />
        ) : (
          <div className="flex grow flex-col items-start gap-3">
            <p className="font-medium">All {plural(summary.total, 'room')} done.</p>
            <Link to="/my-rooms" className={LINK}>
              End shift in My rooms
            </Link>
          </div>
        )}
      </div>
      {summary.saved > 0 ? (
        <Link
          to="/sync"
          className="flex h-12 items-center gap-2 rounded-md border border-am-dot/40 bg-am-bg px-3 text-sm text-am"
        >
          <CloudUpload className="size-4 flex-none" aria-hidden="true" />
          {plural(summary.saved, 'change')} waiting to sync
        </Link>
      ) : null}
      {rest.length > 0 ? (
        <section
          aria-labelledby="after-heading"
          className="overflow-hidden rounded-lg border border-border bg-surface shadow-card"
        >
          <h3 id="after-heading" className="border-b border-border px-5 py-3 font-semibold">
            After that
          </h3>
          <ul className="divide-y divide-border">
            {rest.map((room) => (
              <li key={room.assignmentId}>
                <Link
                  to="/my-rooms"
                  search={{ room: room.assignmentId }}
                  className="flex min-h-12 items-center gap-3 px-5 py-2 transition-colors hover:bg-surface-2"
                >
                  <span className="num text-[15px] font-semibold">
                    <span className="sr-only">Room </span>
                    {room.number}
                  </span>
                  <span className="grow truncate text-sm text-text-2">{kindOf(room)}</span>
                  <Badges room={room} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

const kindOf = (room: ShownShiftRoom) => (room.dndAt ? 'Do not disturb' : cleanKind(room))

function Badges({ room }: { room: ShownShiftRoom }) {
  return (
    <>
      {room.status === 'reclean' ? <StatusBadge tone="amber">Re-clean</StatusBadge> : null}
      {isShiftRush(room) ? <StatusBadge tone="rose">Arrival waiting</StatusBadge> : null}
    </>
  )
}

function NextRoom({ room }: { room: ShownShiftRoom }) {
  const cleaning = room.group === 'cleaning'
  return (
    <div className="flex min-w-0 grow flex-col gap-3">
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-text-2">
          {cleaning ? 'Cleaning now' : 'Next room'}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <span className="num text-[24px] leading-none font-semibold tracking-[-0.02em] sm:text-[28px]">
            {room.number}
          </span>
          <Badges room={room} />
        </span>
        <span className="text-sm text-text-2">{kindOf(room)}</span>
      </div>
      <Link
        to="/my-rooms"
        search={{ room: room.assignmentId }}
        className={`${LINK} self-start max-sm:w-full`}
      >
        Open room {room.number}
        <ArrowRight className="size-4" aria-hidden="true" />
      </Link>
    </div>
  )
}

// Rooms done of assigned: a small ring, not a chart library.
function Ring({ done, of }: { done: number; of: number }) {
  const r = 30
  const length = 2 * Math.PI * r
  const filled = of > 0 ? (done / of) * length : 0
  return (
    <div
      role="img"
      aria-label={`${done} of ${plural(of, 'room')} done`}
      className="relative grid size-14 flex-none place-items-center"
    >
      <svg viewBox="0 0 72 72" className="absolute inset-0 size-14 -rotate-90" aria-hidden="true">
        <circle cx="36" cy="36" r={r} fill="none" stroke="var(--border)" strokeWidth="8" />
        {done > 0 ? (
          <circle
            cx="36"
            cy="36"
            r={r}
            fill="none"
            stroke="var(--pri)"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={`${filled} ${length}`}
          />
        ) : null}
      </svg>
      <span aria-hidden="true" className="num text-center text-sm leading-tight font-semibold">
        {done}
        <span className="block text-[11px] font-medium text-text-2">of {of}</span>
      </span>
    </div>
  )
}
