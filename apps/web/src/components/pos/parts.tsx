// Small pieces the menu and outlet pages share: the offline line, the Available switch (as on
// Settings › Payments) and the shape of a table tile.
import type { TableShape } from '@vento/shared'
import { cn } from '@/lib/cn'

export const NEEDS_CONNECTION = 'Needs a connection'
// The design's offline banner (MenuOffline).
export const MENU_OFFLINE =
  'Menu changes need a connection; tablets keep selling from the menu saved on them.'

export function AvailableSwitch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean
  label: string
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex min-h-11 items-center disabled:cursor-not-allowed disabled:opacity-45 lg:min-h-0"
    >
      <span
        className={cn(
          'relative inline-block h-5 w-9 rounded-full transition-colors',
          checked ? 'bg-pri' : 'bg-surface-3 ring-1 ring-border-strong',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 left-0.5 size-4 rounded-full bg-surface shadow transition-transform',
            checked && 'translate-x-4',
          )}
        />
      </span>
    </button>
  )
}

// Round tables are circles, square ones squares, rectangles twice as wide (the design's table map).
export const shapeClass = (shape: TableShape) =>
  shape === 'round'
    ? 'h-20 w-20 rounded-full'
    : shape === 'square'
      ? 'h-20 w-20 rounded-xl'
      : 'h-20 w-40 rounded-xl'
