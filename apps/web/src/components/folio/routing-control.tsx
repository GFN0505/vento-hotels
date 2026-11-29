// "Folio B pays: Room nights · Everything · Nothing" (spec: "Company folios and routing"; replaces
// brick 10's "Room nights to"). Set from the account at booking; changeable while the stay is booked
// or in house, with a reason once in house. Changing it moves nothing already posted (Move does).
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ROUTING_LABELS, ROUTING_REASONS, type Routing } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Segmented } from '@/components/ui/segmented'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { ReasonPills } from './reason-pills'

const ORDER: readonly Routing[] = ['room_nights', 'everything', 'none']

// "Folio B pays room nights", "Folio B pays everything", "Folio B pays nothing"
export const routingToast = (routing: Routing) =>
  `Folio B pays ${ROUTING_LABELS[routing].toLowerCase()}`

type Props = {
  stayId: string
  routing: Routing
  inHouse: boolean
  online: boolean
}

export function RoutingControl({ stayId, routing, inHouse, online }: Props) {
  const client = useQueryClient()
  const [asking, setAsking] = useState<Routing>()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const set = useMutation({
    mutationFn: (input: { routing: Routing; reason?: string }) =>
      api.folios.setRouting({ stayId, ...input }),
    onSuccess: (_, input) => {
      toast.success(routingToast(input.routing))
      for (const k of [orpc.folios.key(), orpc.frontDesk.key(), orpc.checkOut.key()])
        void client.invalidateQueries({ queryKey: k })
      setAsking(undefined)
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
        label="Folio B pays"
        value={routing}
        disabled={!online || set.isPending}
        options={ORDER.map((value) => ({ value, label: ROUTING_LABELS[value] }))}
        onChange={(next) => {
          if (next === routing) return
          if (inHouse) {
            setProblem(undefined)
            setAsking(next)
          } else set.mutate({ routing: next })
        }}
      />
      {asking ? (
        <Dialog
          open
          onClose={() => (set.isPending ? undefined : setAsking(undefined))}
          title={`Folio B pays ${ROUTING_LABELS[asking].toLowerCase()}?`}
          description="From now on. Charges already posted stay where they are; use Move for those. Recorded with your name."
          className="max-w-[520px]"
          footer={
            <div className="flex w-full justify-end gap-2">
              <Button className="max-lg:h-11" onClick={() => setAsking(undefined)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                className="max-lg:h-11"
                loading={set.isPending}
                onClick={() => {
                  if (reason.trim().length < 3) return setProblem('Add a reason.')
                  set.mutate({ routing: asking, reason: reason.trim() })
                }}
              >
                Change routing
              </Button>
            </div>
          }
        >
          <ReasonPills
            reasons={ROUTING_REASONS}
            value={reason}
            onChange={setReason}
            error={problem}
          />
        </Dialog>
      ) : null}
    </>
  )
}
