// Open room discrepancies on Leakage (design #20 Leakage, LeakageResolve; spec:
// stage-2-room-checks.md, flow 5): on top for the selected hotel, each line in facts ("Room 406 ·
// shown vacant, found used at 10:00 (attendant: Blessing Udo)") with Resolve, a sheet with the
// reason. They stay open until resolved; the person who did the check can't resolve it.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { clockAt, DISCREPANCY_REASON_MAX, type Discrepancy, ROOM_MARK_LABELS } from '@vento/shared'
import { ClipboardCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { plural } from './model'

export function OpenDiscrepancies({
  propertyId,
  timeZone,
}: {
  propertyId: string
  timeZone: string
}) {
  const query = useQuery(orpc.roomChecks.discrepancies.queryOptions({ input: { propertyId } }))
  const [resolving, setResolving] = useState<Discrepancy>()
  const items = query.data?.items ?? []
  if (!items.length) return null
  return (
    <Card>
      <section aria-labelledby="open-discrepancies">
        <div className="flex items-start gap-3 border-b border-border px-4 py-3.5">
          <span className="grid size-9 flex-none place-items-center rounded-md bg-am-bg text-am">
            <ClipboardCheck className="size-4" aria-hidden="true" />
          </span>
          <div className="flex flex-col">
            <h2 id="open-discrepancies" className="font-semibold">
              Open room discrepancies · {items.length}
            </h2>
            <p className="text-sm text-text-2">
              {items.length === 1
                ? '1 room discrepancy needs a reason. It stays open until resolved.'
                : `${plural(items.length, 'room discrepancy', 'room discrepancies')} need a reason. They stay open until resolved.`}
            </p>
          </div>
        </div>
        <ul>
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-4 py-3 last:border-0"
            >
              <span className="flex min-w-0 grow flex-col">
                <span className="num font-medium break-words">{item.words}</span>
                <span className="num text-sm text-text-2">
                  {item.roomTypeName} · sent {clockAt(item.checkedAt, timeZone)}
                  {item.stay ? ` · ${item.stay.reservationNumber} · ${item.stay.guestName}` : ''}
                </span>
              </span>
              {item.canResolve ? (
                <Button className="max-lg:h-11" onClick={() => setResolving(item)}>
                  Resolve
                </Button>
              ) : (
                <span className="text-sm text-text-2">
                  You did this check. The GM or the owner resolves it.
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
      {resolving ? (
        <ResolveSheet
          item={resolving}
          timeZone={timeZone}
          onClose={() => setResolving(undefined)}
        />
      ) : null}
    </Card>
  )
}

function ResolveSheet({
  item,
  timeZone,
  onClose,
}: {
  item: Discrepancy
  timeZone: string
  onClose: () => void
}) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const resolve = useMutation({
    mutationFn: (reason: string) => api.roomChecks.resolve({ id: item.id, reason }),
    onSuccess: () => {
      toast.success(`Room ${item.roomNumber} resolved`)
      void queryClient.invalidateQueries({ queryKey: orpc.roomChecks.key() })
      void queryClient.invalidateQueries({ queryKey: orpc.nightAudit.key() })
      onClose()
    },
  })
  const skipper = item.kind === 'skipper'
  return (
    <ReasonDialog
      open
      title={`Resolve room discrepancy · ${item.roomNumber}`}
      description={item.words}
      label="What happened?"
      hint="Recorded with your name. It shows as resolved in the owner's report."
      confirmLabel="Resolve"
      maxLength={DISCREPANCY_REASON_MAX}
      pending={resolve.isPending}
      error={
        !online
          ? "Resolving needs a connection. Try again when you're back online."
          : resolve.error
            ? problemMessage(resolve.error)
            : undefined
      }
      blocked={!online}
      onConfirm={(reason) => resolve.mutate(reason)}
      onClose={onClose}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-text-2">System</dt>
        <dd>
          {ROOM_MARK_LABELS[skipper ? 'vacant' : 'occupied']}
          {item.stay ? ` · ${item.stay.guestName} · ${item.stay.reservationNumber}` : ''}
        </dd>
        <dt className="text-text-2">Room check</dt>
        <dd>{ROOM_MARK_LABELS[skipper ? 'occupied' : 'vacant']}</dd>
        <dt className="text-text-2">Checked by</dt>
        <dd className="num">
          {item.checkedByName} · {item.time} check · sent {clockAt(item.checkedAt, timeZone)}
        </dd>
      </dl>
    </ReasonDialog>
  )
}
