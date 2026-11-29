// The four tiles (spec: "The queue"): lines to match, desk payments not matched with the oldest's
// age, items over the hotel's threshold (rose when above 0), matched today.
import type { MatchingSummary } from '@vento/shared'
import { CheckCircle2, Hourglass, Landmark, Wallet } from 'lucide-react'
import { StatTile } from '@/components/ui/stat-tile'
import { cn } from '@/lib/cn'

export function MatchingTiles({ summary }: { summary: MatchingSummary }) {
  const oldest = summary.oldestPaymentDays
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatTile icon={Landmark} label="Lines to match" value={summary.linesToMatch} tone="violet" />
      <StatTile
        icon={Wallet}
        label="Desk payments not matched"
        value={summary.paymentsNotMatched}
        context={
          oldest === null
            ? undefined
            : `oldest ${oldest === 0 ? 'today' : oldest === 1 ? '1 day' : `${oldest} days`}`
        }
        tone="blue"
      />
      <StatTile
        icon={Hourglass}
        label={`Over ${summary.flagAfterDays} days`}
        value={<span className={cn(summary.over > 0 && 'text-ro')}>{summary.over}</span>}
        tone={summary.over > 0 ? 'amber' : 'slate'}
      />
      <StatTile
        icon={CheckCircle2}
        label="Matched today"
        value={summary.matchedToday}
        tone="emerald"
      />
    </div>
  )
}

export function MatchingSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading payment matching"
      className="flex flex-col gap-4"
    >
      <span className="h-10 w-64 animate-pulse rounded-sm bg-surface-2" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((n) => (
          <span key={n} className="h-24 animate-pulse rounded-md bg-surface-2" />
        ))}
      </div>
      <span className="h-64 animate-pulse rounded-md bg-surface-2" />
    </div>
  )
}
