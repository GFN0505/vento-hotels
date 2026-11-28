// Reason (required): the spec's pills, with "Other" opening a short text field. The value is the
// pill's words, or what was typed under Other.
import { useId, useState } from 'react'
import { Input } from '@/components/ui/field'
import { cn } from '@/lib/cn'

type Props = {
  label?: string
  reasons: readonly string[]
  value: string
  onChange: (value: string) => void
  error?: string | undefined
  other?: boolean
}

export function ReasonPills({
  label = 'Reason (required)',
  reasons,
  value,
  onChange,
  error,
  other = true,
}: Props) {
  const id = useId()
  const [otherOn, setOtherOn] = useState(value !== '' && !reasons.includes(value))
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="mb-1.5 text-sm font-medium text-text-2">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {[...reasons, ...(other ? ['Other'] : [])].map((reason) => {
          const on = reason === 'Other' ? otherOn : !otherOn && value === reason
          return (
            <button
              key={reason}
              type="button"
              aria-pressed={on}
              onClick={() => {
                if (reason === 'Other') {
                  setOtherOn(true)
                  onChange('')
                } else {
                  setOtherOn(false)
                  onChange(reason)
                }
              }}
              className={cn(
                'inline-flex min-h-11 items-center rounded-full border px-3.5 text-sm lg:min-h-8',
                on
                  ? 'border-pri bg-pri-soft font-medium text-pri-ink'
                  : 'border-border bg-surface hover:bg-surface-2',
              )}
            >
              {reason}
            </button>
          )
        })}
      </div>
      {otherOn ? (
        <Input
          aria-label="Other reason"
          value={value}
          maxLength={200}
          placeholder="e.g. Guest asked at the desk"
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
      {error ? (
        <span id={`${id}-error`} role="alert" className="text-sm text-ro">
          {error}
        </span>
      ) : null}
    </fieldset>
  )
}
