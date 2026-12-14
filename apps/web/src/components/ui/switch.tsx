// An on/off switch with its label and hint beside it, saved the moment it's pressed (a setting, not a
// form field). A real button with role="switch", so Space, Enter and screen readers work as usual;
// the label says what it does, the state is in aria-checked and in the words On or Off.
import { useId } from 'react'
import { cn } from '@/lib/cn'

type Props = {
  label: string
  hint?: string
  checked: boolean
  disabled?: boolean
  busy?: boolean
  onChange: (checked: boolean) => void
}

export function Switch({ label, hint, checked, disabled, busy, onChange }: Props) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span id={`${id}-label`} className="font-medium">
          {label}
        </span>
        {hint ? (
          <span id={`${id}-hint`} className="text-sm text-text-3">
            {hint}
          </span>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        aria-busy={busy || undefined}
        disabled={disabled || busy}
        onClick={() => onChange(!checked)}
        className="inline-flex min-h-11 flex-none items-center gap-2 rounded-sm text-sm font-medium text-text-2 disabled:cursor-not-allowed disabled:opacity-45 lg:min-h-0"
      >
        <span
          aria-hidden="true"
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
        <span aria-hidden="true" className="w-6 text-left">
          {checked ? 'On' : 'Off'}
        </span>
      </button>
    </div>
  )
}
