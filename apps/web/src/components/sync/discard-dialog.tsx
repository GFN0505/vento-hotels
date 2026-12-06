// The confirm before a change leaves the device (design #36 SyncDiscard): what is lost and what to
// do instead. Only a change that needs a person can be discarded (outbox-rules discardItem).
import { useState } from 'react'
import { ConfirmDialog } from '@/components/rates/confirm-dialog'
import { discard, type Queued } from '@/offline/outbox'
import { discardCopy } from '@/offline/sync-queue-model'

export function DiscardDialog({ item, onClose }: { item: Queued; onClose: () => void }) {
  const [pending, setPending] = useState(false)
  const copy = discardCopy(item)
  return (
    <ConfirmDialog
      title={copy.title}
      confirmLabel={copy.confirm}
      destructive
      pending={pending}
      onClose={onClose}
      onConfirm={() => {
        setPending(true)
        void discard(item.input.idempotencyKey).finally(onClose)
      }}
    >
      <p>{copy.body}</p>
    </ConfirmDialog>
  )
}
