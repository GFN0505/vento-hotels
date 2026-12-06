// The front desk's check-ins that didn't sync (spec: stage-1-front-desk-check-in, "needs
// attention"): Vento's words, Open check-in to do it again, and Discard after the sync queue's
// confirm.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { Queued } from '@/offline/outbox'
import { bodyOf } from '@/offline/sync-queue-model'
import { DiscardDialog } from './discard-dialog'
import { useOpenCheckIn } from './use-open-check-in'

export function CheckInsNeedingALook({ items }: { items: Queued[] }) {
  const openCheckIn = useOpenCheckIn()
  const [discarding, setDiscarding] = useState<Queued>()
  if (!items.length) return null
  return (
    <>
      <ul aria-label="Check-ins that need a look" className="flex flex-col gap-1.5">
        {items.map((item) => (
          <li
            key={item.input.idempotencyKey}
            className="flex flex-wrap items-center gap-2 rounded-md border border-am-dot/40 bg-am-bg px-3 py-2 text-sm text-am"
          >
            <span className="grow">{bodyOf(item)}</span>
            {item.kind === 'stays.checkIn' ? (
              <Button size="sm" className="max-lg:h-12" onClick={() => openCheckIn(item)}>
                Open check-in
              </Button>
            ) : null}
            <Button size="sm" className="max-lg:h-12" onClick={() => setDiscarding(item)}>
              Discard…
            </Button>
          </li>
        ))}
      </ul>
      {discarding ? (
        <DiscardDialog item={discarding} onClose={() => setDiscarding(undefined)} />
      ) : null}
    </>
  )
}
