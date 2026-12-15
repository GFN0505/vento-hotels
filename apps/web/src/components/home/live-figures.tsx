// Home's real figures (spec: docs/specs/stage-1-home-figures.md; designs: GMHome's and ExecHome's
// tiles): front desk's day from `home.desk`, everyone who runs the hotel from `home.hotel`, the
// owner's group from `home.group` (shared with the exceptions strip). Each
// tile opens the screen its figure comes from, and the heading says the basis (business date, as
// of when). The last copy is kept on the device (offline/saved-data.ts), so a power cut shows it
// with its time rather than nothing.
import { useQuery } from '@tanstack/react-query'
import {
  Ban,
  BedDouble,
  ChartLine,
  CircleCheck,
  ClipboardCheck,
  Coins,
  DoorOpen,
  Fuel,
  LogIn,
  LogOut,
  type LucideIcon,
  MoonStar,
  Percent,
  RotateCw,
  ScanEye,
  ShieldCheck,
  SprayCan,
  TrendingUp,
  TriangleAlert,
  Wallet,
  Wrench,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StatTile } from '@/components/ui/stat-tile'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import {
  basisOf,
  deskTiles,
  groupBasisOf,
  groupTiles,
  hotelTiles,
  type Tile,
  type TileIcon,
} from './figures-model'

const ICONS: Record<TileIcon, LucideIcon> = {
  arrivals: LogIn,
  departures: LogOut,
  inHouse: BedDouble,
  roomsLeft: DoorOpen,
  occupancy: Percent,
  shift: Wallet,
  audit: MoonStar,
  approvals: ShieldCheck,
  exceptions: Ban,
  adr: Coins,
  revpar: ChartLine,
  revenue: TrendingUp,
  arrivalRooms: LogIn,
  dirty: SprayCan,
  inspections: ClipboardCheck,
  outOfOrder: Ban,
  discrepancies: ScanEye,
  urgent: TriangleAlert,
  workOrders: Wrench,
  done: CircleCheck,
  diesel: Fuel,
}

type Props = { heading: string; propertyId: string }

export function DeskFigures({ heading, propertyId }: Props) {
  const query = useQuery(orpc.home.desk.queryOptions({ input: { propertyId } }))
  return (
    <LiveFigures
      heading={heading}
      basis={query.data ? basisOf(query.data) : null}
      tiles={query.data ? deskTiles(query.data) : null}
      placeholders={5}
      failed={query.isError && !query.data}
      onRetry={() => void query.refetch()}
    />
  )
}

export function HotelFigures({ heading, propertyId }: Props) {
  const query = useQuery(orpc.home.hotel.queryOptions({ input: { propertyId } }))
  return (
    <LiveFigures
      heading={heading}
      basis={query.data ? basisOf(query.data) : null}
      tiles={query.data ? hotelTiles(query.data) : null}
      placeholders={6}
      failed={query.isError && !query.data}
      onRetry={() => void query.refetch()}
    />
  )
}

export function GroupFigures({ heading }: { heading: string }) {
  const query = useQuery(orpc.home.group.queryOptions())
  return (
    <LiveFigures
      heading={heading}
      basis={query.data ? groupBasisOf(query.data) : null}
      tiles={query.data ? groupTiles(query.data) : null}
      placeholders={4}
      failed={query.isError && !query.data}
      onRetry={() => void query.refetch()}
    />
  )
}

// Two columns on phones (an odd last tile spans both), three on tablets, then one row of five or
// two rows of three on desktops.
const COLUMNS: Record<number, string> = {
  4: 'lg:grid-cols-4',
  5: 'lg:grid-cols-3 xl:grid-cols-5',
  6: 'lg:grid-cols-3',
  7: 'lg:grid-cols-4',
  8: 'lg:grid-cols-4',
}

export function LiveFigures({
  heading,
  basis,
  tiles,
  placeholders,
  failed,
  onRetry,
}: {
  heading: string
  basis: string | null
  tiles: Tile[] | null
  placeholders: number
  failed: boolean
  onRetry: () => void
}) {
  const count = tiles?.length ?? placeholders
  return (
    <section aria-labelledby="figures-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="figures-heading" className="text-lg font-semibold tracking-[-0.01em]">
          {heading}
        </h2>
        {basis ? <p className="text-[13px] text-text-2">{basis}</p> : null}
      </div>
      {failed ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-5 shadow-card"
        >
          <p className="text-sm text-text-2">We couldn't load today's figures.</p>
          <Button variant="default" size="lg" onClick={onRetry}>
            <RotateCw className="size-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : (
        <div
          className={cn('grid grid-cols-2 gap-3 sm:gap-4', COLUMNS[count] ?? 'lg:grid-cols-4')}
          aria-busy={tiles ? undefined : true}
        >
          {tiles
            ? tiles.map((tile, index) => (
                <FigureCard
                  key={tile.key}
                  tile={tile}
                  wide={index === tiles.length - 1 && tiles.length % 2 === 1}
                />
              ))
            : Array.from({ length: placeholders }, (_, index) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholders that never reorder.
                  key={index}
                  aria-hidden="true"
                  className={cn(
                    'h-[120px] animate-pulse rounded-lg border border-border bg-surface-2 sm:h-[140px]',
                    index === placeholders - 1 && placeholders % 2 === 1 && 'max-lg:col-span-2',
                  )}
                />
              ))}
        </div>
      )}
    </section>
  )
}

function FigureCard({ tile, wide }: { tile: Tile; wide: boolean }) {
  return (
    <StatTile
      icon={ICONS[tile.key]}
      label={tile.label}
      value={tile.value}
      context={tile.context}
      tone={tile.tone}
      to={tile.to}
      search={tile.search}
      via="/"
      className={cn(wide && 'max-lg:col-span-2')}
    >
      {tile.progress ? <Progress {...tile.progress} /> : null}
      {tile.note ? (
        <span className={cn('text-[13px] sm:text-sm', tile.note.over ? 'text-am' : 'text-text-2')}>
          {tile.note.text}
        </span>
      ) : null}
    </StatTile>
  )
}

// A thin line of how far through the day: length reads more accurately than a ring (research §1.5).
export function Progress({ done, of, label }: { done: number; of: number; label: string }) {
  const percent = of > 0 ? Math.round((done / of) * 100) : 0
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={of}
      aria-valuenow={done}
      className="block h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
    >
      <span className="block h-full rounded-full bg-pri" style={{ width: `${percent}%` }} />
    </span>
  )
}
