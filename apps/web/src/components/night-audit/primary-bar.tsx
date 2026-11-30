// The step's one primary button with its line ("2 checks block the audit", "Night audit needs a
// connection."): at the foot of the aside on a desktop, stuck to the bottom of the screen on a
// phone.
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import type { Primary } from './model'

type Props = {
  primary: Primary
  onPress: () => void
  loading?: boolean
  phone?: boolean
}

export function PrimaryBar({ primary, onPress, loading, phone }: Props) {
  return (
    <div
      className={cn(
        'flex flex-col gap-2',
        phone &&
          'sticky bottom-0 z-10 -mx-4 border-t border-border bg-surface px-4 py-3 sm:-mx-6 sm:px-6 lg:hidden',
      )}
    >
      {primary.note ? (
        <span className={cn('text-sm', primary.tone === 'rose' ? 'text-ro' : 'text-text-3')}>
          {primary.note}
        </span>
      ) : null}
      <Button
        variant="primary"
        size="lg"
        className="w-full max-lg:h-12"
        disabled={primary.disabled}
        loading={loading ?? false}
        onClick={onPress}
      >
        {primary.label}
      </Button>
    </div>
  )
}
