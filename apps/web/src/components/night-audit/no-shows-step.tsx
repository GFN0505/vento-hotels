// Step 2, no-shows (spec: "No-shows (step 2)"): every arrival for the business date not checked in,
// oldest first, each decided with the desk's own actions, or all the rest at once with "Mark 2 as
// no-show" (their terms' penalties, no waivers; one confirm lists each). A row that fails keeps its
// message; the rest are marked. Nothing is marked without someone pressing a button.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type AuditArrival,
  type MarkNoShowsResult,
  type NightAuditState,
  newId,
} from '@vento/shared'
import { CircleCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { api, orpc } from '@/lib/api'
import { isConnectionProblem, problemMessage } from '@/lib/errors'
import { NEEDS_CONNECTION, NO_SHOWS_ONLY, naira, shortDate } from './model'
import { type ArrivalAction, NoShowRow } from './no-show-row'

type Props = {
  state: NightAuditState
  online: boolean
  onAction: (action: ArrivalAction, arrival: AuditArrival) => void
}

const CHUNK = 100

const arrivals = (n: number) => (n === 1 ? '1 arrival' : `${n} arrivals`)

export function NoShowsStep({ state, online, onAction }: Props) {
  const client = useQueryClient()
  const D = shortDate(state.hotel.businessDate)
  const rows = state.arrivals
  const [confirming, setConfirming] = useState(false)
  const [failures, setFailures] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string>()
  // One key per chunk of 100 (the server takes up to 200 a request), kept when the connection drops
  // so a resend replays the chunks already marked.
  const keys = useRef<string[]>([])
  const mark = useMutation({
    mutationFn: async () => {
      const results: MarkNoShowsResult['results'] = []
      for (let i = 0; i * CHUNK < rows.length; i++) {
        keys.current[i] ??= newId()
        const chunk = rows.slice(i * CHUNK, (i + 1) * CHUNK)
        const done = await api.nightAudit.markNoShows({
          idempotencyKey: keys.current[i] as string,
          propertyId: state.hotel.id,
          // A group's rooms are marked one by one (brick 14).
          reservations: chunk.map((a) => ({
            reservationId: a.reservationId,
            version: a.version,
            ...(a.group ? { stayId: a.stayId } : {}),
          })),
        })
        results.push(...done.results)
      }
      return { results }
    },
    onSuccess: async ({ results }) => {
      keys.current = []
      setConfirming(false)
      setProblem(undefined)
      const marked = results.filter((r) => r.marked).length
      setFailures(
        Object.fromEntries(
          results.filter((r) => !r.marked).map((r) => [r.reservationId, r.message ?? '']),
        ),
      )
      if (marked > 0) toast.success(`${arrivals(marked)} marked no-show`)
      for (const k of [orpc.nightAudit.key(), orpc.reservations.key(), orpc.frontDesk.key()]) {
        void client.invalidateQueries({ queryKey: k })
      }
    },
    onError: (error) => {
      if (!isConnectionProblem(error as { status?: number })) keys.current = []
      setConfirming(false)
      setProblem(problemMessage(error))
    },
  })

  const n = rows.length
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="font-semibold">
          {n === 0 ? `No-shows for ${D}` : `${arrivals(n)} for ${D} not checked in`}
        </h2>
        {n > 0 && state.canMarkNoShows ? (
          <Button
            className="max-lg:h-11"
            disabled={!online}
            title={online ? undefined : NEEDS_CONNECTION}
            onClick={() => setConfirming(true)}
          >
            Mark {n} as no-show
          </Button>
        ) : null}
      </div>
      {n === 0 ? (
        <p className="flex items-center gap-2.5 px-4 py-5 text-text-2" role="status">
          <CircleCheck className="size-5 flex-none text-em" aria-hidden="true" />
          Every arrival for {D} is decided.
        </p>
      ) : (
        <>
          {state.canMarkNoShows ? null : (
            <p className="border-b border-border px-4 py-2.5 text-sm text-text-2">
              {NO_SHOWS_ONLY}
            </p>
          )}
          {problem ? (
            <p role="alert" className="mx-4 mt-3 rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
              {problem}
            </p>
          ) : null}
          <ul className="divide-y divide-border">
            {rows.map((a) => (
              <NoShowRow
                key={a.stayId}
                arrival={a}
                canAct={state.canMarkNoShows}
                online={online}
                failure={failures[a.reservationId]}
                onAction={onAction}
              />
            ))}
          </ul>
        </>
      )}
      <Dialog
        open={confirming}
        onClose={() => (mark.isPending ? undefined : setConfirming(false))}
        title={`Mark ${arrivals(n)} as no-show?`}
        footer={
          <>
            <Button onClick={() => setConfirming(false)} disabled={mark.isPending} data-autofocus>
              Keep deciding
            </Button>
            <Button
              variant="primary"
              disabled={!online}
              loading={mark.isPending}
              onClick={() => mark.mutate()}
            >
              Mark {n === 1 ? '1 no-show' : `${n} no-shows`}
            </Button>
          </>
        }
      >
        {/* A long night's list scrolls on its own, so the dialog stays one screen. */}
        <ScrollRegion label="Arrivals to mark" className="max-h-60 overflow-y-auto">
          <ul className="num flex flex-col gap-1.5">
            {rows.map((a) => (
              <li key={a.stayId} className="break-words">
                {a.reservationNumber} · {a.roomTypeName} ·{' '}
                {a.penalty ? `penalty ${naira(a.penalty.amount)}` : 'no penalty'}
              </li>
            ))}
          </ul>
        </ScrollRegion>
        <p className="mt-3 text-text-2">
          Every night is released. Waivers are asked one at a time.
        </p>
      </Dialog>
    </Card>
  )
}
