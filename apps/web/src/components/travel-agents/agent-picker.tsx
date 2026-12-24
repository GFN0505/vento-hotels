// Pick a travel agent on a booking (spec: stage-4-travel-agents, "Booking"; pattern: the corporate
// account picker): type a name and the group's active agencies come back, with their commission %.
// The last answers are kept on the device, so the picker works from the saved list offline (an agent
// archived meanwhile is refused when the booking is sent). ARIA 1.2 combobox: arrows, Enter, Escape.
import { useQuery } from '@tanstack/react-query'
import { type AgentSearchItem, formatCommission } from '@vento/shared'
import { Search, X } from 'lucide-react'
import { type KeyboardEvent, useEffect, useId, useState } from 'react'
import { Input } from '@/components/ui/field'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'

type Props = {
  propertyId: string
  value: AgentSearchItem | undefined
  onChange: (picked: AgentSearchItem | undefined) => void
  hint?: string | undefined
  disabled?: boolean
}

const lineOf = (item: AgentSearchItem) => {
  const commission = formatCommission(item.commissionPercent)
  const plans = item.ratePlanIds.length
  return [
    commission ? `${commission} commission` : null,
    plans
      ? plans === 1
        ? '1 linked plan here'
        : `${plans} linked plans here`
      : 'No linked plan here',
  ]
    .filter(Boolean)
    .join(' · ')
}

export function AgentPicker({ propertyId, value, onChange, hint, disabled }: Props) {
  const id = useId()
  const listId = `${id}-list`
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 200)
    return () => clearTimeout(timer)
  }, [text])
  const search = useQuery({
    ...orpc.travelAgents.search.queryOptions({ input: { q, propertyId } }),
    enabled: open && Boolean(propertyId),
    placeholderData: (previous) => previous,
  })
  const rows = search.data?.items ?? []
  // As the account picker: once the results are for what's typed, Enter picks the top match (D60).
  const settled = Boolean(q) && q === text.trim() && !search.isPlaceholderData && !search.isFetching
  const current = active >= 0 ? active : settled && rows.length > 0 ? 0 : -1
  const choose = (item: AgentSearchItem) => {
    onChange(item)
    setText('')
    setOpen(false)
    setActive(-1)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      if (rows.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((current + step + rows.length) % rows.length)
    } else if (event.key === 'Enter' && open && current >= 0) {
      event.preventDefault()
      const row = rows[current]
      if (row) choose(row)
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
  }
  const expanded = open && rows.length > 0
  const optionId = (index: number) => `${id}-option-${index}`
  return (
    <div className="relative flex flex-col gap-1.5" data-no-enter>
      <label htmlFor={id} className="text-sm font-medium text-text-2">
        Travel agent
      </label>
      {value ? (
        <div className="flex min-h-11 items-center gap-2 rounded-sm border border-pri-line bg-pri-soft px-3 py-1.5 lg:min-h-9">
          <span className="min-w-0 grow">
            <span className="font-medium text-pri-ink">{value.name}</span>
            <span className="num text-sm text-text-2"> · {lineOf(value).toLowerCase()}</span>
          </span>
          {disabled ? null : (
            <button
              type="button"
              id={id}
              aria-label={`Remove ${value.name}`}
              onClick={() => onChange(undefined)}
              className="grid size-11 flex-none place-items-center rounded-sm text-text-3 hover:bg-surface hover:text-text lg:size-7"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      ) : (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-3"
            aria-hidden="true"
          />
          <Input
            id={id}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-activedescendant={expanded && current >= 0 ? optionId(current) : undefined}
            aria-describedby={hint ? `${id}-message` : undefined}
            placeholder="Agency name"
            value={text}
            autoComplete="off"
            disabled={disabled}
            onChange={(event) => {
              setText(event.target.value)
              setOpen(true)
              setActive(-1)
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={onKeyDown}
            className="h-11 pl-9 lg:h-9"
          />
          <div
            id={listId}
            role="listbox"
            aria-label="Travel agents"
            hidden={!expanded}
            className="absolute top-full right-0 left-0 z-30 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-surface p-1 shadow-[var(--shadow-lg)]"
          >
            {rows.map((row, index) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the field handles the keys (aria-activedescendant).
              <div
                key={row.id}
                id={optionId(index)}
                role="option"
                tabIndex={-1}
                aria-selected={index === current}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(row)}
                className={cn(
                  'flex cursor-pointer flex-col rounded-sm px-2.5 py-2',
                  index === current ? 'bg-pri-soft' : 'hover:bg-surface-2',
                )}
              >
                <span className="font-medium">{row.name}</span>
                <span className="text-sm text-text-2">{lineOf(row)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <p id={`${id}-message`} className="text-sm text-text-3">
        {open && q && search.data && rows.length === 0 ? `No active agent matches “${q}”.` : hint}
      </p>
    </div>
  )
}
