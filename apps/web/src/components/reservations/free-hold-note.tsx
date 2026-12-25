// A room reserved free on the booking site (decision 0056): when it goes back on sale, and Keep the
// room for a guest who called or is standing at the desk.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ReservationDetail } from '@vento/shared'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { instantLabel } from './format'

export function FreeHoldNote({ data, online }: { data: ReservationDetail; online: boolean }) {
  const client = useQueryClient()
  const keep = useMutation(
    orpc.bookingSite.keepRoom.mutationOptions({
      onSuccess: async () => {
        await client.invalidateQueries({ queryKey: orpc.reservations.key() })
        toast.success('Room kept. It won’t be released.')
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  if (data.freeHold?.status !== 'holding') return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-am-bg px-5 py-3">
      <p className="min-w-0 text-sm text-am">
        <span className="font-semibold">Reserved free on the booking site.</span> If the guest
        hasn't checked in or paid, the room goes back on sale at{' '}
        <span className="num">{instantLabel(data.freeHold.until, data.property.timeZone)}</span>.
      </p>
      {data.actions.canManage ? (
        <Button
          className="max-lg:h-11"
          disabled={!online}
          loading={keep.isPending}
          onClick={() => keep.mutate({ reservationId: data.id })}
        >
          Keep the room
        </Button>
      ) : null}
    </div>
  )
}
