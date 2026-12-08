// "Room charges: Allowed · Off" (Stage 3 brick 6, spec: docs/specs/stage-3-post-to-room.md): the
// desk's one switch per stay. Off needs a reason (e.g. "Pays cash only") and stops the restaurant and
// bars posting bills to this room, online and offline; on needs none.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ROOM_CHARGES_REASONS } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Segmented } from '@/components/ui/segmented'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { ReasonPills } from './reason-pills'

type Props = { stayId: string; allowed: boolean; reason: string | null; online: boolean }

export function RoomChargesControl({ stayId, allowed, reason: why, online }: Props) {
  const client = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const set = useMutation({
    mutationFn: (input: { allowed: boolean; reason?: string }) =>
      api.folios.setRoomCharges({ stayId, ...input }),
    onSuccess: (_, input) => {
      toast.success(input.allowed ? 'Room charges allowed' : 'Room charges turned off')
      void client.invalidateQueries({ queryKey: orpc.folios.key() })
      void client.invalidateQueries({ queryKey: orpc.pos.key() })
      setAsking(false)
      setReason('')
    },
    onError: (error) => {
      if (asking) setProblem(problemMessage(error))
      else toast.error(problemMessage(error))
    },
  })
  return (
    <>
      <Segmented
        label="Room charges"
        value={allowed ? 'on' : 'off'}
        disabled={!online || set.isPending}
        options={[
          { value: 'on', label: 'Allowed' },
          { value: 'off', label: 'Off' },
        ]}
        onChange={(next) => {
          if (next === 'on' && !allowed) set.mutate({ allowed: true })
          if (next === 'off' && allowed) {
            setProblem(undefined)
            setAsking(true)
          }
        }}
      />
      {!allowed && why ? <span className="text-sm text-text-2">{why}</span> : null}
      {asking ? (
        <Dialog
          open
          onClose={() => (set.isPending ? undefined : setAsking(false))}
          title="Turn off room charges?"
          description="The restaurant and bars can't post bills to this room. Recorded with your name."
          className="max-w-[520px]"
          footer={
            <div className="flex w-full justify-end gap-2">
              <Button className="max-lg:h-11" onClick={() => setAsking(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                className="max-lg:h-11"
                loading={set.isPending}
                onClick={() => {
                  if (reason.trim().length < 3) return setProblem('Add a reason.')
                  set.mutate({ allowed: false, reason: reason.trim() })
                }}
              >
                Turn off
              </Button>
            </div>
          }
        >
          <ReasonPills
            reasons={ROOM_CHARGES_REASONS}
            value={reason}
            onChange={setReason}
            error={problem}
          />
        </Dialog>
      ) : null}
    </>
  )
}
