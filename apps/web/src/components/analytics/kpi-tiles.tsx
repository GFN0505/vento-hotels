// The five figures at the top (spec: stage-6-analytics, "KPI definitions"; tiles as in design
// ExecHome): Occupancy, ADR, RevPAR, TRevPAR and Revenue, each with its change on the comparison.
// Whole naira on the tiles, the exact amount for screen readers. Null is a dash (no rooms to
// divide by), never a zero.
import { type AnalyticsFigure, type AnalyticsOverview, ROOM_FIGURES } from '@vento/shared'
import { change, compactNaira, fullNaira, type Kind, percent, wholeNaira } from './model'
import { Bone, ChangeMark } from './states'

type Tile = {
  key: keyof AnalyticsOverview['kpis']
  label: string
  // The industry code (ADR, RevPAR, TRevPAR), small under the plain name.
  code?: string
  kind: Kind
  // Revenue reads compact ("₦48.2m"); the per-room figures in whole naira.
  compact?: boolean
  hint?: string
}

const TILES: readonly Tile[] = [
  { key: 'occupancy', label: 'Occupancy', kind: 'points' },
  ...(['adr', 'revpar', 'trevpar'] as const).map((key) => ({
    key,
    label: ROOM_FIGURES[key].name,
    code: ROOM_FIGURES[key].code,
    kind: 'money' as const,
    hint: `${ROOM_FIGURES[key].means}.`,
  })),
  {
    key: 'revenue',
    label: 'Revenue',
    kind: 'money',
    compact: true,
    hint: 'Before VAT, consumption tax and service charge.',
  },
]

export function KpiTiles({ data }: { data: AnalyticsOverview | undefined }) {
  return (
    <ul className="an-tiles" aria-label="Key figures">
      {TILES.map((tile) => (
        <li key={tile.key} className={`an-tile is-${tile.key}`}>
          <span className="an-tile-label">{tile.label}</span>
          {tile.code ? <span className="an-tile-code">{tile.code}</span> : null}
          {data ? (
            <TileBody tile={tile} figure={data.kpis[tile.key]} data={data} />
          ) : (
            <>
              <Bone width="60%" height={28} />
              <Bone width="80%" />
            </>
          )}
          {tile.hint ? <span className="an-tile-hint">{tile.hint}</span> : null}
        </li>
      ))}
    </ul>
  )
}

function TileBody({
  tile,
  figure,
  data,
}: {
  tile: Tile
  figure: AnalyticsFigure
  data: AnalyticsOverview
}) {
  const moved = change(figure.value, figure.compared, tile.kind, data.comparison)
  return (
    <>
      <span className="an-tile-value num">
        <FigureValue value={figure.value} kind={tile.kind} compact={tile.compact} />
      </span>
      <ChangeMark change={moved} full />
    </>
  )
}

export function FigureValue({
  value,
  kind,
  compact,
}: {
  value: string | null
  kind: Kind
  compact?: boolean | undefined
}) {
  if (value === null) {
    return (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">No rooms available to divide by</span>
      </>
    )
  }
  if (kind === 'points') return <>{percent(value)}</>
  return (
    <>
      <span aria-hidden="true">{compact ? compactNaira(value) : wholeNaira(value)}</span>
      <span className="sr-only">{fullNaira(value)}</span>
    </>
  )
}
