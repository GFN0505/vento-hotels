// Late charges on Front desk › Departures (spec: stage-2-minibar.md, rule 5, plan ⚑ 14): minibar
// posted after the guest's folio closed. Nothing went on the folio; the desk collects it (its own
// charge or payment) or writes it off, and Resolve records which with a note. Shown only when the
// hotel has open ones. Needs folio.post; resolving needs a connection.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  formatMoney,
  LATE_CHARGE_NOTE_MAX,
  LATE_CHARGE_OUTCOME_LABELS,
  LATE_CHARGE_REFERENCE_MAX,
  type LateCharge,
  type LateChargeOutcome,
  lateChargeReferenceSchema,
} from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { reasonProblem } from '@/components/ui/reason-dialog'
import { Segmented } from '@/components/ui/segmented'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

const OUTCOMES = (Object.keys(LATE_CHARGE_OUTCOME_LABELS) as LateChargeOutcome[]).map((value) => ({
  value,
  label: LATE_CHARGE_OUTCOME_LABELS[value],
}))

export function LateCharges({ propertyId, timeZone }: { propertyId: string; timeZone: string }) {
  const online = useOnline()
  const [resolving, setResolving] = useState<LateCharge>()
  const query = useQuery({
    ...orpc.minibar.lateCharges.queryOptions({ input: { propertyId } }),
    refetchInterval: 60_000,
  })
  const items = query.data?.items ?? []
  if (items.length === 0) return null
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
  return (
    <Card>
      <section aria-labelledby="late-charges-title">
        <div className="border-b border-border px-4 py-3">
          <h2 id="late-charges-title" className="font-semibold">
            Late charges · <span className="num">{items.length}</span>
          </h2>
          <p className="text-sm text-text-2">
            Minibar used after the guest's folio closed. Nothing was posted.
          </p>
        </div>
        <ul>
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 last:border-0"
            >
              <span className="flex min-w-0 grow flex-col">
                <span className="font-medium">
                  Room {item.roomNumber} · Minibar <span className="num">{naira(item.total)}</span>{' '}
                  · {item.byName} · <span className="num">{time.format(new Date(item.at))}</span>
                </span>
                <span className="text-sm text-text-3">
                  {item.guestName} · {item.reservationNumber} ·{' '}
                  {item.lines.map((line) => `${line.name} × ${line.qty}`).join(', ')}
                </span>
              </span>
              <Button
                className="max-lg:h-11"
                disabled={!online || item.own}
                title={
                  item.own
                    ? 'You posted this. Someone else at the desk resolves it.'
                    : online
                      ? undefined
                      : 'Resolving needs a connection.'
                }
                onClick={() => setResolving(item)}
              >
                Resolve
                <span className="sr-only"> room {item.roomNumber}</span>
              </Button>
            </li>
          ))}
        </ul>
      </section>
      {resolving ? (
        <Resolve key={resolving.id} item={resolving} onClose={() => setResolving(undefined)} />
      ) : null}
    </Card>
  )
}

function Resolve({ item, onClose }: { item: LateCharge; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [outcome, setOutcome] = useState<LateChargeOutcome>('collected')
  const [note, setNote] = useState('')
  const [reference, setReference] = useState('')
  const [problem, setProblem] = useState<string>()
  const [referenceProblem, setReferenceProblem] = useState<string>()
  const collected = outcome === 'collected'
  const resolve = useMutation({
    mutationFn: () =>
      api.minibar.resolveLateCharge({
        id: item.id,
        outcome,
        note: note.trim(),
        ...(collected ? { reference: reference.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success(`Room ${item.roomNumber} late charge resolved`)
      void queryClient.invalidateQueries({ queryKey: orpc.minibar.lateCharges.key() })
      onClose()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const submit = () => {
    const parsed = lateChargeReferenceSchema.safeParse(reference)
    const missing = collected && !parsed.success ? parsed.error.issues[0]?.message : undefined
    const found = reasonProblem(note)
    setReferenceProblem(missing)
    setProblem(found)
    if (missing || found) {
      document.getElementById(missing ? 'late-charge-reference' : 'late-charge-note')?.focus()
      return
    }
    resolve.mutate()
  }
  return (
    <Dialog
      open
      onClose={() => {
        if (!resolve.isPending) onClose()
      }}
      title={`Resolve Room ${item.roomNumber} · ${naira(item.total)}`}
      description={`${item.guestName} · posted by ${item.byName}. Collecting it is a charge or payment you take at the desk.`}
      footer={
        <>
          <Button onClick={onClose} disabled={resolve.isPending}>
            Cancel
          </Button>
          <Button variant="primary" loading={resolve.isPending} onClick={submit}>
            Resolve late charge
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Segmented label="What happened" value={outcome} options={OUTCOMES} onChange={setOutcome} />
        {collected ? (
          <Field
            id="late-charge-reference"
            label="Receipt, RRN or folio number"
            value={reference}
            maxLength={LATE_CHARGE_REFERENCE_MAX}
            hint="Where the money is, e.g. the POS RRN."
            error={referenceProblem}
            onChange={(event) => setReference(event.target.value)}
          />
        ) : null}
        <Field
          id="late-charge-note"
          label="Note"
          value={note}
          maxLength={LATE_CHARGE_NOTE_MAX}
          hint="Recorded with your name."
          error={problem}
          validate={reasonProblem}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
    </Dialog>
  )
}
