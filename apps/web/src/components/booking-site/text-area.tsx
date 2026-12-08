// A labelled multi-line field with a character count, for the booking site's texts.
import { useId } from 'react'

type Props = {
  label: string
  value: string
  max: number
  rows?: number
  hint?: string
  error?: string | undefined
  placeholder?: string
  readOnly?: boolean
  onChange: (value: string) => void
}

export function TextArea({
  label,
  value,
  max,
  rows = 3,
  hint,
  error,
  placeholder,
  readOnly,
  onChange,
}: Props) {
  const id = useId()
  return (
    <div className="flex min-w-0 grow flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        maxLength={max}
        value={value}
        placeholder={placeholder}
        readOnly={readOnly}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-message`}
        onChange={(event) => onChange(event.currentTarget.value)}
        className="w-full rounded-sm border border-input bg-surface px-2.5 py-2 text-[16px] text-text placeholder:text-text-3 focus:border-ring focus:ring-3 focus:ring-pri-line focus-visible:outline-none read-only:bg-surface-2 aria-invalid:border-ro-dot aria-invalid:ring-3 aria-invalid:ring-ro-bg lg:text-base"
      />
      <p id={`${id}-message`} className="flex justify-between gap-3 text-sm">
        <span className={error ? 'text-ro' : 'text-text-2'}>{error ?? hint ?? ''}</span>
        <span className="num flex-none text-text-3">
          {value.length}/{max}
        </span>
      </p>
    </div>
  )
}
