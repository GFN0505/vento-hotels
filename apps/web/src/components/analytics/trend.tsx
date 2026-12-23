// The trend (spec: stage-6-analytics, "Trend chart"): occupancy or RevPAR per business date (Year to
// date: per week), this period solid and the comparison dotted, aligned by day of the period. Days
// without a close are gaps. The figure shown is in the URL (?chart=revpar). A table with every
// point stands in for the drawing for screen readers.
import { type AnalyticsOverview, ROOM_FIGURES } from '@vento/shared'
import { Segmented } from '@/components/ui/segmented'
import { percent, pointDate, wholeNaira } from './model'
import { Bone, Section } from './states'
import { type Metric, TrendChart } from './trend-chart'

type Props = {
  data: AnalyticsOverview | undefined
  metric: Metric
  onMetric: (metric: Metric) => void
}

const METRICS = [
  { value: 'occupancy', label: 'Occupancy' },
  { value: 'revpar', label: ROOM_FIGURES.revpar.name },
] as const

export function TrendSection({ data, metric, onMetric }: Props) {
  const unit = data?.trend.unit ?? 'day'
  const compared = Boolean(data?.trend.points.some((p) => p.comparedOccupancy !== null))
  return (
    <Section
      id="an-trend"
      title="Trend"
      hint={unit === 'week' ? 'Week by week' : 'Night by night'}
      aside={
        <Segmented
          label="Figure on the chart"
          hideLabel
          value={metric}
          options={METRICS}
          onChange={onMetric}
        />
      }
    >
      {data ? (
        <>
          <Legend
            current={data.period.label}
            compared={compared && data.comparison ? data.comparison.label : null}
          />
          <TrendChart points={data.trend.points} unit={unit} metric={metric} />
          <TrendTable data={data} />
        </>
      ) : (
        <div className="an-chart-bone" aria-hidden="true">
          <Bone width="100%" height={220} />
        </div>
      )}
    </Section>
  )
}

function Legend({ current, compared }: { current: string; compared: string | null }) {
  return (
    <div className="an-legend" aria-hidden="true">
      <span>
        <i className="an-swatch" />
        {current}
      </span>
      {compared ? (
        <span>
          <i className="an-swatch is-dotted" />
          {compared}
        </span>
      ) : null}
    </div>
  )
}

function TrendTable({ data }: { data: AnalyticsOverview }) {
  const { unit, points } = data.trend
  const dash = (value: string | null, money: boolean) =>
    value === null ? 'No figures' : money ? wholeNaira(value) : percent(value)
  return (
    // Wrapped: a table ignores its own 1px width, so the clipping box is a div.
    <div className="sr-only">
      <table>
        <caption>
          Occupancy and {ROOM_FIGURES.revpar.name.toLowerCase()}{' '}
          {unit === 'week' ? 'by week' : 'by night'}
        </caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Occupancy</th>
            <th scope="col">{ROOM_FIGURES.revpar.name}</th>
            {data.comparison ? (
              <>
                <th scope="col">Compared date</th>
                <th scope="col">Occupancy then</th>
                <th scope="col">{ROOM_FIGURES.revpar.name} then</th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.date}>
              <th scope="row">{pointDate(p.date, unit)}</th>
              <td>{dash(p.occupancy, false)}</td>
              <td>{dash(p.revpar, true)}</td>
              {data.comparison ? (
                <>
                  <td>{p.comparedDate ? pointDate(p.comparedDate, unit) : 'None'}</td>
                  <td>{dash(p.comparedOccupancy, false)}</td>
                  <td>{dash(p.comparedRevpar, true)}</td>
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
