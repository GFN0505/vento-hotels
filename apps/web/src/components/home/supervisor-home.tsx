// The housekeeping supervisor's Home (spec: docs/specs/stage-2-housekeeping-homes.md): will rooms
// be ready for today's arrivals? Tiles from the room status board's own read (and Leakage's open
// room discrepancies for those who read them), a small grid of every room by floor coloured by its
// status, and each attendant's progress. Lazy-loaded with Home; the board's query is the one the
// board page uses, kept on the device for a power cut.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { Board, BoardRoom } from '@vento/shared'
import { Check } from 'lucide-react'
import { floorsOf, shortName, toneOf } from '@/components/housekeeping/board-model'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { basisOf, plural } from './figures-model'
import { isArrivalRoom, supervisorTiles } from './floor-model'
import { LiveFigures, Progress } from './live-figures'

type Props = { heading: string; propertyId: string; readsDiscrepancies: boolean }

export function useDiscrepancyRooms(propertyId: string, enabled: boolean): string[] | null {
  const query = useQuery({
    ...orpc.roomChecks.discrepancies.queryOptions({ input: { propertyId } }),
    enabled,
  })
  if (!enabled || !query.data) return null
  return [...new Set(query.data.items.map((item) => item.roomNumber))]
}

export function SupervisorHome({ heading, propertyId, readsDiscrepancies }: Props) {
  const query = useQuery(orpc.housekeeping.board.queryOptions({ input: { propertyId } }))
  const discrepancies = useDiscrepancyRooms(propertyId, readsDiscrepancies)
  const board = query.data
  return (
    <>
      <LiveFigures
        heading={heading}
        basis={
          board
            ? basisOf({ hotel: board.hotel, asOf: new Date(query.dataUpdatedAt).toISOString() })
            : null
        }
        tiles={board ? supervisorTiles(board, discrepancies) : null}
        placeholders={readsDiscrepancies ? 5 : 4}
        failed={query.isError && !board}
        onRetry={() => void query.refetch()}
      />
      {board ? (
        <div className="flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(0,1fr)_300px] xl:items-start">
          <RoomGrid board={board} />
          <Attendants attendants={board.attendants.filter((person) => person.rooms > 0)} />
        </div>
      ) : null}
    </>
  )
}

const TILE = {
  em: 'bg-em-bg text-em',
  am: 'bg-am-bg text-am',
  ro: 'bg-ro-bg text-ro',
} as const

// "12 dirty · 31 clean · 4 out of order"
function legendOf(rooms: readonly BoardRoom[]): string {
  const out = rooms.filter((room) => room.outOfOrder).length
  const dirty = rooms.filter((room) => !room.outOfOrder && room.status === 'dirty').length
  return [`${dirty} dirty`, `${rooms.length - dirty - out} clean`, `${out} out of order`].join(
    ' · ',
  )
}

// One small tile per room; each floor is one link to the board at that floor.
function RoomGrid({ board }: { board: Board }) {
  const floors = floorsOf(board.rooms)
  return (
    <section
      aria-labelledby="grid-heading"
      className="overflow-hidden rounded-lg border border-border bg-surface shadow-card"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border px-5 py-4">
        <h2 id="grid-heading" className="text-base font-semibold">
          Rooms by floor
        </h2>
        <span className="num text-sm text-text-3">{legendOf(board.rooms)}</span>
      </header>
      <ul>
        {floors.map((floor) => (
          <li key={floor.floor} className="border-b border-border last:border-b-0">
            <Link
              to="/housekeeping"
              hash={`floor-${floor.floor}`}
              className="flex flex-col gap-2 px-5 py-3 transition-colors hover:bg-surface-2"
            >
              <span className="text-sm font-medium text-text-2">
                {floor.name}
                {/* Inline and zero-sized, as on the board: read out, never a stray space. */}
                <span className="text-[0px]">: {floor.summary}</span>
              </span>
              <span aria-hidden="true" className="flex flex-wrap gap-1.5">
                {floor.rooms.map((room) => (
                  <span
                    key={room.id}
                    className={cn(
                      'num relative inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[12px] font-semibold',
                      TILE[toneOf(room)],
                    )}
                  >
                    {room.number}
                    {room.status === 'inspected' && !room.outOfOrder ? (
                      <Check className="size-3" strokeWidth={3} />
                    ) : null}
                    {isArrivalRoom(room) ? <span className="size-1.5 rounded-full bg-pri" /> : null}
                  </span>
                ))}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-5 py-3 text-[13px] text-text-2">
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-pri" aria-hidden="true" />
          Arrival today
        </span>
        <span className="flex items-center gap-1.5">
          <Check className="size-3" strokeWidth={3} aria-hidden="true" />
          Inspected
        </span>
      </p>
    </section>
  )
}

function Attendants({ attendants }: { attendants: Board['attendants'] }) {
  return (
    <section
      aria-labelledby="attendants-heading"
      className="overflow-hidden rounded-lg border border-border bg-surface shadow-card"
    >
      <header className="border-b border-border px-5 py-4">
        <h2 id="attendants-heading" className="text-base font-semibold">
          Attendants on shift
        </h2>
      </header>
      {attendants.length === 0 ? (
        <p className="px-5 py-6 text-sm text-text-2">
          No rooms assigned yet. Assign them on the room status board.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {attendants.map((person) => (
            <li key={person.id}>
              <Link
                to="/housekeeping"
                search={{ attendant: person.id }}
                className="flex flex-col gap-2 px-5 py-3 transition-colors hover:bg-surface-2"
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="font-medium">{shortName(person.name)}</span>
                  <span className="num text-sm text-text-2">
                    {person.done} of {plural(person.rooms, 'room')}
                  </span>
                </span>
                <Progress
                  done={person.done}
                  of={person.rooms}
                  label={`${person.name}: rooms done`}
                />
                {person.fails > 0 ? (
                  <StatusBadge tone="amber" className="self-start">
                    {person.fails} sent back
                  </StatusBadge>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
