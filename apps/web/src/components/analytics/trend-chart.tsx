// The trend's drawing: an inline SVG rather than a chart library, so the page stays light on a
// mid-range phone (bundle-budget.json). Lines are drawn on a 100 × 100 box stretched to the card with
// strokes that don't stretch; labels, the hover line and the tooltip are HTML placed by percent.
// Positions only: no money is calculated here. Pointer or arrow keys pick a point.
import type { AnalyticsTrendPoint } from '@vento/shared'
import { type PointerEvent, useState } from 'react'
import { compactNaira, niceMax, percent, pointDate, wholeNaira } from './model'

export type Metric = 'occupancy' | 'revpar'

type Props = { points: readonly AnalyticsTrendPoint[]; unit: 'day' | 'week'; metric: Metric }

const read = (p: AnalyticsTrendPoint, metric: Metric, then: boolean) =>
  metric === 'occupancy'
    ? then
      ? p.comparedOccupancy
      : p.occupancy
    : then
      ? p.comparedRevpar
      : p.revpar

const show = (v: string | null, metric: Metric) =>
  v === null ? 'No figures' : metric === 'occupancy' ? percent(v) : wholeNaira(v)

// "21 Dec, 78.4%; 21 Nov, 74.0%": what a screen reader hears on each point.
function spoken(p: AnalyticsTrendPoint | undefined, unit: 'day' | 'week', metric: Metric) {
  if (!p) return ''
  const now = `${pointDate(p.date, unit)}, ${show(read(p, metric, false), metric)}`
  if (!p.comparedDate) return now
  return `${now}; ${pointDate(p.comparedDate, unit)}, ${show(read(p, metric, true), metric)}`
}

// Runs of consecutive points with a value, as one SVG path each: a gap where a day has none.
function paths(ys: readonly (number | null)[], xOf: (i: number) => number): string[] {
  const out: string[] = []
  let run: string[] = []
  ys.forEach((y, i) => {
    if (y === null) {
      if (run.length) out.push(run.join(' '))
      run = []
      return
    }
    run.push(`${run.length ? 'L' : 'M'}${xOf(i).toFixed(2)} ${y.toFixed(2)}`)
  })
  if (run.length) out.push(run.join(' '))
  // A lone point is a zero-length line; its round cap draws a dot.
  return out.map((d) => (d.includes('L') ? d : `${d} h0`))
}

export function TrendChart({ points, unit, metric }: Props) {
  const [active, setActive] = useState<number | null>(null)
  const n = points.length
  const xOf = (i: number) => (n <= 1 ? 50 : (i / (n - 1)) * 100)
  const values = points.flatMap((p) => [read(p, metric, false), read(p, metric, true)])
  const top =
    metric === 'occupancy'
      ? 100
      : niceMax(Math.max(0, ...values.map((v) => (v === null ? 0 : Number.parseFloat(v)))))
  const yOf = (v: string | null) => (v === null ? null : 100 - (Number.parseFloat(v) / top) * 100)
  const now = points.map((p) => yOf(read(p, metric, false)))
  const then = points.map((p) => yOf(read(p, metric, true)))
  const every = unit === 'week' ? 4 : 7
  const axis = (v: number) => (metric === 'occupancy' ? `${v}%` : compactNaira(String(v)))

  const pick = (event: PointerEvent<HTMLInputElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const at = (event.clientX - box.left) / box.width
    setActive(Math.min(n - 1, Math.max(0, Math.round(at * (n - 1)))))
  }
  const point = active === null ? undefined : points[active]

  return (
    <div className="an-chart">
      <div className="an-plot">
        {[1, 0.5, 0].map((f) => (
          <span key={f} className="an-grid" aria-hidden="true" style={{ top: `${(1 - f) * 100}%` }}>
            <span>{axis(top * f)}</span>
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {paths(then, xOf).map((d) => (
            <path key={`then-${d}`} d={d} className="an-line is-then" />
          ))}
          {paths(now, xOf).map((d) => (
            <path key={`now-${d}`} d={d} className="an-line" />
          ))}
        </svg>
        {point && active !== null ? (
          <Hover
            point={point}
            x={xOf(active)}
            now={now[active]}
            then={then[active]}
            unit={unit}
            metric={metric}
          />
        ) : null}
        {/* A range over the points: arrow keys, Home and End walk them and say each one's figures;
            a pointer over the chart picks the nearest. The table under the chart has them all. */}
        <input
          type="range"
          className="an-hit"
          min={0}
          max={Math.max(0, n - 1)}
          step={1}
          value={active ?? n - 1}
          aria-label="Point on the trend chart"
          aria-valuetext={spoken(points[active ?? n - 1], unit, metric)}
          onChange={(event) => setActive(Number(event.target.value))}
          onPointerMove={pick}
          onPointerLeave={(event) => {
            if (document.activeElement !== event.currentTarget) setActive(null)
          }}
          onFocus={() => setActive((i) => i ?? n - 1)}
          onBlur={() => setActive(null)}
        />
      </div>
      <div className="an-axis" aria-hidden="true">
        {points.map((p, i) =>
          i % every === 0 ? (
            <span
              key={p.date}
              className={i % (every * 2) === 0 ? undefined : 'is-minor'}
              style={{ left: `${xOf(i)}%` }}
            >
              {pointDate(p.date, 'day')}
            </span>
          ) : null,
        )}
      </div>
    </div>
  )
}

function Hover({
  point,
  x,
  now,
  then,
  unit,
  metric,
}: {
  point: AnalyticsTrendPoint
  x: number
  now: number | null | undefined
  then: number | null | undefined
  unit: 'day' | 'week'
  metric: Metric
}) {
  return (
    <>
      <span className="an-cursor" style={{ left: `${x}%` }} />
      {now != null ? <span className="an-dot" style={{ left: `${x}%`, top: `${now}%` }} /> : null}
      {then != null ? (
        <span className="an-dot is-then" style={{ left: `${x}%`, top: `${then}%` }} />
      ) : null}
      <div className={`an-tip${x > 60 ? ' is-left' : ''}`} style={{ left: `${x}%` }}>
        <span>
          <i className="an-swatch" />
          {pointDate(point.date, unit)}
          <b className="num">{show(read(point, metric, false), metric)}</b>
        </span>
        {point.comparedDate ? (
          <span>
            <i className="an-swatch is-dotted" />
            {pointDate(point.comparedDate, unit)}
            <b className="num">{show(read(point, metric, true), metric)}</b>
          </span>
        ) : null}
      </div>
    </>
  )
}
