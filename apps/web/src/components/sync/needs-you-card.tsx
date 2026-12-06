// One change Vento didn't apply (design #36): the change as the title, Vento's words as the body
// (facts, never blame), what kind and when, and what the person can do about it.
import { useProperty } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import type { Queued } from '@/offline/outbox'
import {
  actionsOf,
  badgeOf,
  bodyOf,
  hotelIdOf,
  kindName,
  noteOf,
  problemOf,
  savedAt,
} from '@/offline/sync-queue-model'
import { clock } from './sync-format'
import { useOpenCheckIn } from './use-open-check-in'

type Props = {
  item: Queued
  online: boolean
  onRetry: () => void
  onOk: () => void
  onDiscard: () => void
}

export function NeedsYouCard({ item, online, onRetry, onOk, onDiscard }: Props) {
  const { properties } = useProperty()
  const openCheckIn = useOpenCheckIn()
  const kept = problemOf(item) === 'kept'
  const hotelId = hotelIdOf(item)
  const hotel = properties.length > 1 ? properties.find((p) => p.id === hotelId)?.name : undefined
  const meta = [kindName(item.kind), `saved ${clock(savedAt(item))}`, hotel]
    .filter(Boolean)
    .join(' · ')
  const titleId = `sync-${item.input.idempotencyKey}`

  return (
    <li
      aria-labelledby={titleId}
      className={cn(
        'flex flex-col gap-3 rounded-lg border bg-surface p-4 shadow-card',
        kept ? 'border-border' : 'border-am-dot/50',
      )}
    >
      <div className="flex flex-col gap-1">
        {/* The badge sits beside the title only, so the reason keeps the card's width on a phone. */}
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <h3 id={titleId} className="min-w-0 text-[15px] font-semibold break-words">
            {item.label}
          </h3>
          <StatusBadge tone={kept ? 'slate' : 'amber'}>{badgeOf(item)}</StatusBadge>
        </div>
        <p className="text-text-2 break-words">{bodyOf(item)}</p>
        {noteOf(item) ? <p className="text-sm text-text-2">{noteOf(item)}</p> : null}
        <p className="num text-sm text-text-3">{meta}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {actionsOf(item).map((action) => {
          if (action === 'ok') {
            return (
              <Button
                key={action}
                className="max-lg:h-12 max-lg:px-5"
                aria-label={`OK, ${item.label}`}
                onClick={onOk}
              >
                OK
              </Button>
            )
          }
          if (action === 'retry') {
            return (
              <Button
                key={action}
                variant="primary"
                className="max-lg:h-12 max-lg:px-5"
                disabled={!online}
                aria-label={`Retry ${item.label}`}
                aria-describedby={online ? undefined : 'sync-needs-connection'}
                onClick={onRetry}
              >
                Retry
              </Button>
            )
          }
          if (action === 'open-check-in' && item.kind === 'stays.checkIn') {
            return (
              <Button
                key={action}
                variant="primary"
                className="max-lg:h-12 max-lg:px-5"
                aria-label={`Open check-in for ${item.guestName}`}
                onClick={() => openCheckIn(item)}
              >
                Open check-in
              </Button>
            )
          }
          return (
            <Button
              key={action}
              variant="ghost"
              className="max-lg:h-12 max-lg:px-5"
              aria-label={`Discard… ${item.label}`}
              onClick={onDiscard}
            >
              Discard…
            </Button>
          )
        })}
      </div>
    </li>
  )
}
