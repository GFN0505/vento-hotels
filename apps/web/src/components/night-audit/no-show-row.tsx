// One arrival not checked in (spec: "No-shows (step 2)"): number, guest, room type, room or "No
// room", source, guarantee, deposit held, the penalty its terms give, the latest note (truncated,
// whole on hover and to screen readers). Actions reuse the desk's own: Check in, Change dates, Mark
// no-show, and Cancel under More.
import { type AuditArrival, dec, type ReservationSource, SOURCE_LABELS } from '@vento/shared'
import { MoreHorizontal } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { naira } from './model'

export type ArrivalAction = 'check_in' | 'modify' | 'no_show' | 'cancel'

const GUARANTEE: Record<string, string> = {
  deposit: 'Guaranteed by deposit',
  company: 'Guaranteed by the company',
  none: 'Not guaranteed',
}

type Props = {
  arrival: AuditArrival
  canAct: boolean
  online: boolean
  failure: string | undefined
  onAction: (action: ArrivalAction, arrival: AuditArrival) => void
}

export function NoShowRow({ arrival: a, canAct, online, failure, onAction }: Props) {
  const source = SOURCE_LABELS[a.source as ReservationSource] ?? a.source
  const facts = [
    a.roomTypeName,
    a.roomNumber ? `Room ${a.roomNumber}` : 'No room',
    source,
    GUARANTEE[a.guarantee] ?? a.guarantee,
    ...(dec(a.depositHeld).greaterThan(0) ? [`Deposit held ${naira(a.depositHeld)}`] : []),
  ]
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
          <span className="font-medium break-words">
            <span className="num">{a.reservationNumber}</span> · {a.guestName}
          </span>
          <span className="text-sm break-words text-text-2">{facts.join(' · ')}</span>
          <span className="num text-sm break-words">
            {a.penalty ? a.penalty.label : 'No penalty · not guaranteed'}
          </span>
          {a.note ? (
            <span className="truncate text-sm text-text-3" title={a.note}>
              Note: {a.note}
            </span>
          ) : null}
        </div>
        {canAct ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              className="max-lg:h-11"
              disabled={!online}
              aria-label={`Check in ${a.guestName}`}
              onClick={() => onAction('check_in', a)}
            >
              Check in
            </Button>
            <Button
              size="sm"
              className="max-lg:h-11"
              disabled={!online}
              aria-label={`Change dates for ${a.guestName}`}
              onClick={() => onAction('modify', a)}
            >
              Change dates
            </Button>
            <Button
              size="sm"
              className="max-lg:h-11"
              disabled={!online}
              aria-label={`Mark no-show ${a.guestName}`}
              onClick={() => onAction('no_show', a)}
            >
              Mark no-show
            </Button>
            <More
              label={`More for ${a.guestName}`}
              disabled={!online}
              onCancel={() => onAction('cancel', a)}
            />
          </div>
        ) : null}
      </div>
      {failure ? (
        <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
          {failure}
        </p>
      ) : null}
    </li>
  )
}

function More({
  label,
  disabled,
  onCancel,
}: {
  label: string
  disabled: boolean
  onCancel: () => void
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    // A menu: focus its first item on open, arrows move between items, Esc closes back to More.
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const away = (event: Event) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    const esc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        trigger.current?.focus()
        return
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const items = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
      if (items.length === 0) return
      event.preventDefault()
      const at = items.indexOf(document.activeElement as HTMLElement)
      const step = event.key === 'ArrowDown' ? 1 : -1
      items[(at + step + items.length) % items.length]?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div ref={box} className="relative">
      <Button
        ref={trigger}
        size="icon"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal className="size-4" aria-hidden="true" />
      </Button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-1 w-56 overflow-hidden rounded-md border border-border bg-surface py-1 shadow-[var(--shadow-lg)]"
        >
          <button
            type="button"
            role="menuitem"
            className="flex min-h-11 w-full items-center px-3 text-left text-ro hover:bg-surface-2 lg:min-h-9"
            onClick={() => {
              setOpen(false)
              onCancel()
            }}
          >
            Cancel reservation
          </button>
        </div>
      ) : null}
    </div>
  )
}
