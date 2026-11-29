// The credit meter (design #10 `.meter`; design-system: brand within the limit, amber "Near the
// limit" at 80% or more, rose "Over limit", always with words): exposure ÷ limit, group-wide.
// Readers without city ledger figures see the status badge only, never the amounts.
import { CREDIT_STATUS_LABELS, type CreditView } from '@vento/shared'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { CREDIT_TONES, METER_FILL, usedOf } from './format'

type Props = {
  credit: Pick<CreditView, 'status' | 'limit' | 'exposure' | 'usedPercent'>
  // The account the meter is for, so a screen reader hears whose credit it is.
  name: string
  // "₦4,420,000.00 of ₦15,000,000.00" under the bar.
  showUsed?: boolean
  className?: string
}

export function CreditMeter({ credit, name, showUsed = true, className }: Props) {
  const label = CREDIT_STATUS_LABELS[credit.status]
  const used = usedOf(credit)
  if (credit.status === 'rates_only' || credit.usedPercent === null) {
    return (
      <span className={cn('flex flex-col items-start gap-1', className)}>
        <StatusBadge tone={CREDIT_TONES[credit.status]}>{label}</StatusBadge>
      </span>
    )
  }
  const percent = Math.min(100, Math.max(0, credit.usedPercent))
  return (
    <span className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <span className="flex items-center justify-between gap-2">
        {credit.status === 'within' ? (
          <span className="num text-sm text-text-2">{percent}% used</span>
        ) : (
          <StatusBadge tone={CREDIT_TONES[credit.status]}>{label}</StatusBadge>
        )}
        {credit.status === 'within' ? <span className="sr-only">{label}</span> : null}
      </span>
      {/* biome-ignore lint/a11y/useSemanticElements: a styled bar; <meter> can't be styled the same in every browser. */}
      <span
        role="meter"
        aria-label={`Credit used by ${name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}% · ${label}${used ? ` · ${used}` : ''}`}
        className="block h-1.5 overflow-hidden rounded-full bg-surface-3"
      >
        <span
          className={cn('block h-full rounded-full', METER_FILL[credit.status])}
          style={{ width: `${percent}%` }}
        />
      </span>
      {showUsed && used ? <span className="num text-sm text-text-2">{used}</span> : null}
    </span>
  )
}
