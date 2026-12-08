// The reservation detail's messages (spec flow 6: "The reservation detail's activity shows the same
// messages"): this booking's confirmation, reminder and review request with their status, under
// Activity. Shown with the guests_sales module on; online only (it's read from the server).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { GUEST_MESSAGE_KIND_LABELS } from '@vento/shared'
import { toast } from 'sonner'
import { instantLabel } from '@/components/reservations/format'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { channelLabel, MessageStatus } from './log-table'

type Props = { reservationId: string; propertyId: string; timeZone: string }

export function ReservationMessages(props: Props) {
  const me = useMe()
  if (!me.has('guests_sales')) return null
  return <Messages {...props} />
}

function Messages({ reservationId, propertyId, timeZone }: Props) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const log = useQuery({
    ...orpc.guestMessages.log.queryOptions({
      input: { propertyId, reservationId, page: 1, pageSize: 20 },
    }),
    enabled: online,
  })
  const resend = useMutation(
    orpc.guestMessages.resend.mutationOptions({
      onSuccess: () => {
        toast.success('Sending again')
        void queryClient.invalidateQueries({ queryKey: orpc.guestMessages.log.key() })
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  const rows = log.data?.items ?? []
  if (rows.length === 0) return null
  return (
    <Card className="self-start">
      <h2 className="border-b border-border px-5 py-3.5 text-[15px] font-semibold">
        Messages to the guest
      </h2>
      <ol className="flex flex-col gap-3 px-5 py-4">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-col gap-1">
            <span className="font-medium">
              {GUEST_MESSAGE_KIND_LABELS[row.kind]} · {channelLabel(row)}
            </span>
            <MessageStatus row={row} />
            <span className="num text-sm text-text-3">
              {row.recipient ? `${row.recipient} · ` : ''}
              {instantLabel(row.at, timeZone)}
            </span>
            {row.canResend && online ? (
              <Button
                size="sm"
                className="self-start max-lg:h-11"
                loading={resend.isPending && resend.variables?.id === row.id}
                onClick={() => resend.mutate({ propertyId, id: row.id })}
              >
                Send again
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
    </Card>
  )
}
