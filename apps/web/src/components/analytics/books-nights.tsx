// The next 90 nights on the books, a bar each (spec: stage-6-analytics, "On the books"): occupancy on
// the books per night, weekends shaded behind their bars. An inline SVG (no chart library, for the
// speed budget); each bar's native tooltip gives the night and its figures, and the summary line
// carries them for screen readers.
import type { AnalyticsOnTheBooks } from '@vento/shared'
import { dec, shortDay } from '@vento/shared'
import { count, wholePercent } from './model'

type Night = AnalyticsOnTheBooks['nightly'][number]

const STEP = 4
const BAR = 3

export function BooksNights({ nightly }: { nightly: readonly Night[] }) {
  if (nightly.length === 0) return null
  const first = nightly[0]
  const last = nightly.at(-1)
  const busiest = nightly.reduce<Night | undefined>(
    (best, n) =>
      n.occupancy !== null && (!best?.occupancy || dec(n.occupancy).gt(best.occupancy)) ? n : best,
    undefined,
  )
  const width = nightly.length * STEP
  return (
    <figure className="an-nights">
      <div className="an-nights-plot">
        <span className="an-grid" aria-hidden="true" style={{ top: '0%' }}>
          <span>100%</span>
        </span>
        <span className="an-grid" aria-hidden="true" style={{ top: '50%' }}>
          <span>50%</span>
        </span>
        <svg viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" aria-hidden="true">
          {nightly.map((n, i) => {
            // Drawing only: the bar's height on a 100-unit box.
            const h = n.occupancy === null ? 0 : Math.min(100, Number(n.occupancy))
            return (
              <g key={n.date}>
                {n.weekend ? (
                  <rect x={i * STEP - 0.5} y={0} width={STEP} height={100} className="an-weekend" />
                ) : null}
                <rect x={i * STEP} y={100 - h} width={BAR} height={h} className="an-night-bar">
                  <title>
                    {`${shortDay(n.date)} · ${wholePercent(n.occupancy)} · ${count(n.booked)} of ${count(n.available)} rooms`}
                  </title>
                </rect>
              </g>
            )
          })}
        </svg>
      </div>
      <div className="an-axis" aria-hidden="true">
        {nightly.map((n, i) =>
          i % 14 === 0 ? (
            <span
              key={n.date}
              className={i % 28 === 0 ? undefined : 'is-minor'}
              style={{ left: `${((i * STEP + BAR / 2) / width) * 100}%` }}
            >
              {shortDay(n.date)}
            </span>
          ) : null,
        )}
      </div>
      <figcaption>
        <span className="an-legend">
          <span>
            <i className="an-swatch is-bar" />
            Occupancy on the books
          </span>
          <span>
            <i className="an-swatch is-weekend" />
            Weekends
          </span>
        </span>
        <span className="sr-only">
          {first && last ? `Nights from ${shortDay(first.date)} to ${shortDay(last.date)}. ` : ''}
          {busiest ? `Busiest: ${shortDay(busiest.date)}, ${wholePercent(busiest.occupancy)}.` : ''}
        </span>
      </figcaption>
    </figure>
  )
}
