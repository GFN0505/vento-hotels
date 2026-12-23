// Faults reported on this device and not sent yet (fix brief D28): a card at the top of Open, so a
// fault logged with no connection is on the board straight away, marked as waiting to send. It
// becomes the real work order card when the outbox has sent it.
import { StatusBadge } from '@/components/ui/status-badge'
import { type FaultCommand, type Queued, useOutbox } from '@/offline/outbox'

export type PendingFault = Queued & FaultCommand

export function usePendingFaults(propertyId: string, memberId: string | undefined) {
  return useOutbox().filter(
    (item): item is PendingFault =>
      item.kind === 'workOrders.report' &&
      item.state === 'waiting' &&
      item.memberId === memberId &&
      item.input.propertyId === propertyId,
  )
}

export function PendingFaultCard({ item }: { item: PendingFault }) {
  // "Fault in 503 · AC not cooling" → "503 · AC not cooling", as the board's own cards read.
  const headline = item.label.replace(/^Fault in /, '')
  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5 rounded-[10px] border border-dashed border-am-dot/60 bg-surface p-3">
      <span className="num min-w-0 font-medium break-words">{headline}</span>
      <span className="flex flex-wrap gap-1.5">
        {item.input.urgent ? <StatusBadge tone="rose">Urgent</StatusBadge> : null}
        <StatusBadge tone="amber">Pending</StatusBadge>
      </span>
      <span className="text-sm text-text-2">
        Saved on this device · sends when you're back online
      </span>
    </div>
  )
}
