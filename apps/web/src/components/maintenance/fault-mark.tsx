// The wrench (spec: stage-2-work-orders.md, flow 6): a room with a work order not resolved yet shows
// it with its title on the housekeeping board, the front desk rows and the tape chart, so nobody
// gives 503 to a guest without knowing. And the faults the server refused when they synced, for the
// person who reported them to read and discard (never dropped silently).
import { faultWords, type RoomFault } from '@vento/shared'
import { AlertTriangle, Wrench, X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { dismiss, useOutbox } from '@/offline/outbox'

export function FaultMark({ fault, className }: { fault: RoomFault; className?: string }) {
  const words = faultWords(fault)
  return (
    <span
      title={words}
      className={cn('inline-flex flex-none items-center gap-1 text-am', className)}
    >
      <Wrench className="size-3.5 flex-none" aria-hidden="true" />
      <span className="sr-only">Fault: {words}</span>
    </span>
  )
}

export function RefusedFaults({ memberId }: { memberId: string | undefined }) {
  const refused = useOutbox().filter(
    (item) =>
      item.kind === 'workOrders.report' && item.state === 'attention' && item.memberId === memberId,
  )
  if (!refused.length) return null
  return (
    <ul aria-label="Faults not sent" className="flex flex-col gap-2">
      {refused.map((item) => (
        <li
          key={item.input.idempotencyKey}
          className="flex items-start gap-3 rounded-md bg-am-bg px-3.5 py-3 text-am"
        >
          <AlertTriangle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
          <span className="grow text-sm">{item.message ?? `${item.label}: not sent.`}</span>
          <button
            type="button"
            onClick={() => void dismiss(item.input.idempotencyKey)}
            className="-m-2 grid size-12 flex-none place-items-center rounded-sm hover:bg-surface/40"
            aria-label="Discard"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}
