// The period and the comparison (spec: stage-6-analytics, "Zero settings": four periods, two
// comparisons). Joined choices on wider screens; on a phone two compact native selects in a bar that
// stays at the top while the figures scroll. Year to date compares with last year only. Offline,
// both are disabled: a new period needs the server.
import {
  ANALYTICS_COMPARE_LABELS,
  ANALYTICS_PERIOD_LABELS,
  ANALYTICS_PERIODS,
  type AnalyticsCompare,
  type AnalyticsPeriod,
  comparesFor,
} from '@vento/shared'
import { useId } from 'react'
import { Segmented } from '@/components/ui/segmented'

type Props = {
  period: AnalyticsPeriod
  compare: AnalyticsCompare
  disabled: boolean
  onPeriod: (period: AnalyticsPeriod) => void
  onCompare: (compare: AnalyticsCompare) => void
}

const periodOptions = ANALYTICS_PERIODS.map((value) => ({
  value,
  label: ANALYTICS_PERIOD_LABELS[value],
}))

export function Controls({ period, compare, disabled, onPeriod, onCompare }: Props) {
  const compareOptions = comparesFor(period).map((value) => ({
    value,
    label: ANALYTICS_COMPARE_LABELS[value],
  }))
  return (
    <>
      <div className="an-controls">
        <Segmented
          label="Period"
          value={period}
          options={periodOptions}
          disabled={disabled}
          onChange={onPeriod}
        />
        <Segmented
          label="Compare with"
          value={compare}
          options={compareOptions}
          disabled={disabled}
          onChange={onCompare}
        />
      </div>
      <div className="an-picks">
        <Pick
          label="Period"
          value={period}
          options={periodOptions}
          disabled={disabled}
          onChange={onPeriod}
        />
        <Pick
          label="Compare with"
          value={compare}
          options={compareOptions}
          disabled={disabled}
          onChange={onCompare}
        />
      </div>
    </>
  )
}

function Pick<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  disabled: boolean
  onChange: (value: T) => void
}) {
  const id = useId()
  return (
    <div className="an-pick">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const next = options.find((o) => o.value === event.target.value)
          if (next) onChange(next.value)
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}
