// Waiting to sync · nothing to do (design #36): the person's changes still on the device, oldest
// first. A table's columns on a wide screen, stacked lines on a phone; nothing to press, they send
// by themselves.
import { StatusBadge } from '@/components/ui/status-badge'
import type { Queued } from '@/offline/outbox'
import { kindName, savedAt } from '@/offline/sync-queue-model'
import { clock } from './sync-format'

export function WaitingList({ items, sending }: { items: Queued[]; sending: boolean }) {
  return (
    <section
      aria-labelledby="waiting"
      className="overflow-hidden rounded-lg border border-border bg-surface shadow-card"
    >
      <h2 id="waiting" className="border-b border-border px-4 py-3 text-[15px] font-semibold">
        Waiting to sync · nothing to do
      </h2>
      <ul>
        {items.map((item, index) => (
          <li
            key={item.input.idempotencyKey}
            className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-border px-4 py-3 last:border-b-0"
          >
            <span className="num text-sm text-text-2">{clock(savedAt(item))}</span>
            <span className="min-w-0">
              <span className="block break-words">{item.label}</span>
              <span className="block text-sm text-text-3">{kindName(item.kind)}</span>
            </span>
            <StatusBadge tone={sending && index === 0 ? 'blue' : 'amber'}>
              {sending && index === 0 ? 'Sending' : 'Waiting'}
            </StatusBadge>
          </li>
        ))}
      </ul>
    </section>
  )
}
