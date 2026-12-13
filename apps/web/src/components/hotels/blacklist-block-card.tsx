// Block blacklisted guests (Stage 4 brick 9): the GM's switch per hotel. Off, the desk sees the
// warning and can go on; on, it can't book, walk in or check in a blacklisted guest here. Site, OTA
// and chat bookings are never refused. Saved at once, apart from the page's Save, and audited.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { blacklistedBookingMessage, type Property } from '@vento/shared'
import { toast } from 'sonner'
import { Card } from '@/components/ui/card'
import { YesNo } from '@/components/ui/yes-no'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'

export function BlacklistBlockCard({ hotel, online }: { hotel: Property; online: boolean }) {
  const me = useMe()
  const queryClient = useQueryClient()
  const shown = me.has('guests_sales')
  const key = orpc.guests.blacklistBlock.queryOptions({ input: { propertyId: hotel.id } })
  const block = useQuery({ ...key, enabled: shown })
  const save = useMutation({
    mutationFn: (on: boolean) => api.guests.setBlacklistBlock({ propertyId: hotel.id, on }),
    onSuccess: (next) => {
      queryClient.setQueryData(key.queryKey, next)
      toast.success(
        next.on
          ? `${hotel.name} now blocks blacklisted guests`
          : `${hotel.name} now warns about blacklisted guests`,
      )
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  if (!shown || !block.data) return null
  return (
    <Card className="flex flex-col gap-3 p-5">
      <h2 className="text-[15px] font-semibold">Blacklisted guests</h2>
      <YesNo
        label="Block blacklisted guests"
        hint={
          block.data.on
            ? `The desk sees “${blacklistedBookingMessage(hotel.name)}” Website, OTA and chat bookings still come in and show under Needs attention.`
            : 'The desk sees the warning with the reason, and can go on. Website, OTA and chat bookings always come in.'
        }
        value={block.data.on}
        disabled={!block.data.canSet || !online || save.isPending}
        onChange={(on) => save.mutate(on)}
      />
    </Card>
  )
}
