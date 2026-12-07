// Maintenance's Home (spec: docs/specs/stage-2-housekeeping-homes.md): what's broken that is costing
// a room or a guest? Tiles from the maintenance board's own read and Assets & power's, then the
// urgent work orders oldest first with how long each has been open. Phone first, 48px rows.
// Lazy-loaded with Home.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type WorkOrderCard, workOrderAge } from '@vento/shared'
import { orpc } from '@/lib/api'
import { placeOf, titleOf } from '../maintenance/board-model'
import { basisOf, plural } from './figures-model'
import { maintenanceTiles, urgentOpen } from './floor-model'
import { useClock, workOrdersQuery } from './floor-queries'
import { LiveFigures } from './live-figures'

type Props = { heading: string; propertyId: string; readsPower: boolean }

const URGENT_SHOWN = 5

export function MaintenanceHome({ heading, propertyId, readsPower }: Props) {
  const query = useQuery(workOrdersQuery(propertyId))
  // "Open 2 h 10 min" moves on with the clock, not only when the board refreshes.
  const now = useClock()
  const power = useQuery({
    ...orpc.powerLog.get.queryOptions({ input: { propertyId } }),
    enabled: readsPower,
  })
  const board = query.data
  const urgent = board ? urgentOpen(board) : []
  return (
    <>
      <LiveFigures
        heading={heading}
        basis={
          board
            ? basisOf({ hotel: board.hotel, asOf: new Date(query.dataUpdatedAt).toISOString() })
            : null
        }
        tiles={
          board ? maintenanceTiles(board, readsPower ? (power.data ?? null) : null, now) : null
        }
        placeholders={readsPower ? 5 : 4}
        failed={query.isError && !board}
        onRetry={() => void query.refetch()}
      />
      {urgent.length > 0 ? <UrgentList items={urgent} now={now} /> : null}
    </>
  )
}

const OCCUPANCY = {
  vacant: 'vacant',
  arrival: 'arrival today',
  stayover: 'guest in',
  due_out: 'guest due out',
} as const

function whereOf(item: WorkOrderCard): string {
  if (item.room) return `Room ${item.room.number} · ${OCCUPANCY[item.room.occupancy]}`
  return placeOf(item)
}

function UrgentList({ items, now }: { items: WorkOrderCard[]; now: Date }) {
  const shown = items.slice(0, URGENT_SHOWN)
  return (
    <section
      aria-labelledby="urgent-heading"
      className="overflow-hidden rounded-lg border border-border bg-surface shadow-card"
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
        <h2 id="urgent-heading" className="text-base font-semibold">
          Urgent, oldest first
        </h2>
        {items.length > shown.length ? (
          <span className="text-sm text-text-2">
            {shown.length} of {plural(items.length, 'work order')}
          </span>
        ) : null}
      </header>
      <ul className="divide-y divide-border">
        {shown.map((item) => (
          <li key={item.id}>
            <Link
              to="/maintenance"
              className="flex min-h-12 flex-col gap-0.5 px-5 py-2.5 transition-colors hover:bg-surface-2"
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-medium">
                  <span className="num text-text-2">{item.number}</span> · {titleOf(item)}
                </span>
                <span className="num flex-none text-sm text-am">
                  Open {workOrderAge(item.reportedAt, now)}
                </span>
              </span>
              <span className="text-sm text-text-2">{whereOf(item)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
