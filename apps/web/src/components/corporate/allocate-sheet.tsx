// Allocate / Change allocation on a receipt or an approved credit note's remainder (Stage 5 brick 3,
// "User flow" 3): the same Allocate panel as Receive, for money already on the account. Allocating money left needs no reason;
// changing what is allocated (or its WHT) replaces it and asks why, recorded with the name.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatRateDate, newId } from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { AllocatePanel } from './allocate-panel'
import { type AllocationDrafts, draftsFrom, rowsFrom } from './allocation-rows'
import { naira } from './format'
import { RECEIVE_OFFLINE } from './receive-sheet'

// Exactly one of the two: the money being placed.
export type AllocationSource = { receiptId: string } | { creditNoteId: string }
type Props = { source: AllocationSource; onClose: () => void }

export function AllocateSheet({ source, onClose }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const key = useRef(newId())
  const panel = useQuery({
    ...orpc.cityLedger.allocation.queryOptions({ input: source }),
    enabled: online,
    retry: false,
  })
  const p = panel.data
  const [drafts, setDrafts] = useState<AllocationDrafts>({})
  const [reason, setReason] = useState('')
  useEffect(() => setDrafts(p ? draftsFrom(p.invoices) : {}), [p])
  const out = p ? rowsFrom(p.invoices, drafts) : undefined
  const problem = out && 'problem' in out ? out.problem : undefined
  const save = useMutation({
    mutationFn: () =>
      api.cityLedger.allocate({
        idempotencyKey: key.current,
        ...source,
        allocations: out && 'rows' in out ? out.rows : [],
        ...(p?.changing && reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: () => {
      key.current = newId()
      for (const k of [orpc.corporate.key(), orpc.cityLedger.key()])
        void client.invalidateQueries({ queryKey: k })
      toast.success(p?.changing ? 'Allocation changed' : 'Allocated')
      onClose()
    },
  })
  const title = p?.changing ? 'Change allocation' : 'Allocate'
  return (
    <Sheet
      open
      onClose={() => (save.isPending ? undefined : onClose())}
      title={p ? `${title} ${naira(p.amount)}` : title}
      description={
        p
          ? `${p.from} · ${formatRateDate(p.receivedOn, false)} · ${p.accountName} · ${p.entityName}`
          : undefined
      }
      footer={
        <>
          <span className="grow" />
          {!online ? <span className="text-sm text-text-3">{RECEIVE_OFFLINE}</span> : null}
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!p || !online || Boolean(problem) || p.invoices.length === 0}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {title}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {save.isError ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(save.error)}
          </p>
        ) : null}
        {panel.isPending && online ? (
          <span
            role="status"
            aria-label="Loading the allocation"
            className="h-32 animate-pulse rounded-sm bg-surface-2"
          />
        ) : panel.isError ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(panel.error)}
          </p>
        ) : p ? (
          <>
            <AllocatePanel
              receipt={p.amount}
              source={p.source}
              invoices={p.invoices}
              drafts={drafts}
              onChange={setDrafts}
              disabled={save.isPending}
            />
            {problem ? (
              <p role="alert" className="text-sm text-ro">
                {problem}
              </p>
            ) : null}
            {p.changing ? (
              <Field
                label="Reason for the change"
                hint="Needed when what is allocated changes. Recorded with your name."
                value={reason}
                maxLength={200}
                onChange={(event) => setReason(event.target.value)}
              />
            ) : null}
          </>
        ) : null}
      </div>
    </Sheet>
  )
}
