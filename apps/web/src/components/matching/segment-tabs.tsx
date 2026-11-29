// The five segments as pressed pills (the Deposits held pattern), with the queue's keys.
import { cn } from '@/lib/cn'
import type { Segment } from './search'

const LABELS: Record<Segment, string> = {
  lines: 'Bank lines',
  payments: 'Desk payments',
  matched: 'Matched',
  set_aside: 'Set aside',
  imports: 'Imports',
}

export function SegmentTabs({
  segment,
  onChange,
}: {
  segment: Segment
  onChange: (next: Segment) => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Show</legend>
        {(Object.keys(LABELS) as Segment[]).map((value) => {
          const on = segment === value
          return (
            <button
              key={value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(value)}
              className={cn(
                'inline-flex min-h-11 items-center rounded-full border px-3.5 text-sm lg:min-h-8',
                on
                  ? 'border-pri bg-pri-soft font-medium text-pri-ink'
                  : 'border-border bg-surface hover:bg-surface-2',
              )}
            >
              {LABELS[value]}
            </button>
          )
        })}
      </fieldset>
      {segment === 'lines' ? (
        <p className="hidden text-sm text-text-3 lg:block">
          ↑↓ move · ↵ match · F find · S set aside
        </p>
      ) : null}
    </div>
  )
}
