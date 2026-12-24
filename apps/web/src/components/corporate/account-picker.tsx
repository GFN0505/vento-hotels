// Pick a corporate account (design system: EntityCombobox): type a name or account number and the
// group's active accounts come back from the server, with what each pays for and its credit status.
// Suggested accounts (a bank line's) sit first. ARIA 1.2 combobox: arrows, Enter, Escape.
import { useQuery } from '@tanstack/react-query'
import { type AccountSearchItem, CREDIT_STATUS_LABELS, PAYS_FOR_WORDS } from '@vento/shared'
import { Search, X } from 'lucide-react'
import { type KeyboardEvent, useEffect, useId, useState } from 'react'
import { Input } from '@/components/ui/field'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'

export type Picked = { id: string; number: string; name: string; item?: AccountSearchItem }
type Suggested = { id: string; number: string; name: string; why: string }

type Props = {
  label: string
  hint?: string | undefined
  propertyId: string
  value: Picked | undefined
  onChange: (picked: Picked | undefined) => void
  suggested?: readonly Suggested[]
  error?: string | undefined
  disabled?: boolean
  autoFocus?: boolean
}

// "pays for room nights · Within limit", "rates only"
export const itemLine = (item: AccountSearchItem) =>
  item.paysFor === 'nothing' || item.creditStatus === 'rates_only'
    ? 'Rates only'
    : `${PAYS_FOR_WORDS[item.paysFor].replace(/^p/, 'P')} · ${item.billable ? 'Credit available' : CREDIT_STATUS_LABELS[item.creditStatus]}`

export function AccountPicker(props: Props) {
  const { propertyId, value, onChange, suggested = [], disabled } = props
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
    ...orpc.corporate.search.queryOptions({ input: { q, propertyId } }),
    enabled: open && Boolean(propertyId),
    placeholderData: (previous) => previous,
  })
  const found = (search.data?.items ?? []).filter(
    (item) => !suggested.some((s) => s.id === item.id),
  )
  const rows: { picked: Picked; line: string; group: 'Suggested' | 'Accounts' }[] = [
    ...(q ? [] : suggested).map((s) => ({
      picked: { id: s.id, number: s.number, name: s.name },
      line: s.why,
      group: 'Suggested' as const,
    })),
    ...found.map((item) => ({
      picked: { id: item.id, number: item.number, name: item.name, item },
      line: itemLine(item),
      group: 'Accounts' as const,
    })),
  ]
  // Once the results are for what's typed, the top match is highlighted and Enter picks it, so the
  // only match needs no arrow key first (D60). Not on an empty field: nothing was asked for.
  const settled = Boolean(q) && q === text.trim() && !search.isPlaceholderData && !search.isFetching
  const current = active >= 0 ? active : settled && rows.length > 0 ? 0 : -1
  const choose = (picked: Picked) => {
    onChange(picked)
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
      if (row) choose(row.picked)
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
        {props.label}
      </label>
      {value ? (
        <div className="flex min-h-11 items-center gap-2 rounded-sm border border-pri-line bg-pri-soft px-3 py-1.5 lg:min-h-9">
          <span className="min-w-0 grow">
            <span className="font-medium text-pri-ink">{value.name}</span>
            <span className="num text-sm text-text-2">
              {' '}
              · {value.number}
              {value.item ? ` · ${itemLine(value.item).toLowerCase()}` : ''}
            </span>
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
            aria-invalid={props.error ? true : undefined}
            aria-describedby={props.error || props.hint ? `${id}-message` : undefined}
            placeholder="Name or account number"
            value={text}
            autoComplete="off"
            disabled={disabled}
            autoFocus={props.autoFocus}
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
            aria-label="Corporate accounts"
            hidden={!expanded}
            className="absolute top-full right-0 left-0 z-30 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-surface p-1 shadow-[var(--shadow-lg)]"
          >
            {rows.map((row, index) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the field handles the keys (aria-activedescendant).
              <div
                key={`${row.group}:${row.picked.id}`}
                id={optionId(index)}
                role="option"
                // Highlighted through aria-activedescendant; focus stays in the field.
                tabIndex={-1}
                aria-selected={index === current}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(row.picked)}
                className={cn(
                  'flex cursor-pointer flex-col rounded-sm px-2.5 py-2',
                  index === current ? 'bg-pri-soft' : 'hover:bg-surface-2',
                )}
              >
                <span className="font-medium">
                  {row.picked.name} <span className="num text-text-3">· {row.picked.number}</span>
                </span>
                <span className="text-sm text-text-2">
                  {row.group === 'Suggested' ? `Suggested · ${row.line}` : row.line}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      <p
        id={`${id}-message`}
        role={props.error ? 'alert' : undefined}
        className={cn('text-sm', props.error ? 'text-ro' : 'text-text-3')}
      >
        {props.error ??
          (open && q && search.data && rows.length === 0
            ? `No active account matches “${q}”.`
            : props.hint)}
      </p>
    </div>
  )
}
