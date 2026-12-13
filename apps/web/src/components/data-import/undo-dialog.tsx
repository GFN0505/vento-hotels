// Undo an import (design ImportUndo): what will be removed, what is kept because someone used it
// since, and a reason. The plan is asked of the server when the dialog opens.
import { useMutation, useQuery } from '@tanstack/react-query'
import { DATA_IMPORT_KIND_INFO, type DataImportJob, formatMoney, newId } from '@vento/shared'
import { useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { clock, count, timeLeft } from './format'

const MONEY_LABEL: Partial<Record<DataImportJob['kind'], string>> = {
  reservations: 'Deposits reversed',
  opening_balances: 'Opening balances voided',
  ledger_opening_balances: 'Opening journal reversed',
}

export function UndoDialog({
  job,
  onClose,
  onUndone,
}: {
  job: DataImportJob
  onClose: () => void
  onUndone: (job: DataImportJob) => void
}) {
  const info = DATA_IMPORT_KIND_INFO[job.kind]
  const key = useRef(newId())
  const plan = useQuery(orpc.dataImport.undoPlan.queryOptions({ input: { jobId: job.id } }))
  const undo = useMutation(orpc.dataImport.undo.mutationOptions())
  const removed = plan.data?.removed ?? 0
  const kept = plan.data?.kept ?? []
  return (
    <ReasonDialog
      open
      destructive
      title="Undo this import?"
      description={`${job.fileName} · imported ${clock(job.at)}${job.undoUntil ? ` · ${timeLeft(job.undoUntil)}` : ''}`}
      label="Reason (required)"
      confirmLabel={plan.data ? `Undo ${count(removed, info.one, info.many)}` : 'Undo import'}
      pending={undo.isPending}
      blocked={plan.isPending || removed === 0}
      error={undo.error ? problemMessage(undo.error) : undefined}
      onClose={onClose}
      onConfirm={async (reason) => {
        try {
          const done = await undo.mutateAsync({
            idempotencyKey: key.current,
            jobId: job.id,
            reason,
          })
          const left = done.undo?.kept.length ?? 0
          toast.success(
            `Import undone. ${count(done.undo?.removed ?? 0, info.one, info.many)} removed${left ? `, ${left} kept` : ''}.`,
          )
          onUndone(done)
        } catch {
          // Shown in the dialog.
        }
      }}
    >
      {plan.isPending ? (
        <p className="text-text-3">Checking what can be removed…</p>
      ) : plan.isError && !plan.data ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-ro">{problemMessage(plan.error)}</p>
          <Button
            size="sm"
            className="max-lg:h-11"
            loading={plan.isFetching}
            onClick={() => void plan.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : plan.data ? (
        <div className="flex flex-col gap-3">
          <dl className="grid grid-cols-2 gap-2">
            <div className="rounded-md bg-surface-2 px-3 py-2">
              <dt className="text-sm text-text-2">Removed</dt>
              <dd className="num text-lg font-semibold">{removed.toLocaleString('en-NG')}</dd>
            </div>
            <div className="rounded-md bg-surface-2 px-3 py-2">
              <dt className="text-sm text-text-2">Kept, used since</dt>
              <dd className="num text-lg font-semibold">{kept.length.toLocaleString('en-NG')}</dd>
            </div>
            {plan.data.money && MONEY_LABEL[job.kind] ? (
              <div className="col-span-2 rounded-md bg-surface-2 px-3 py-2">
                <dt className="text-sm text-text-2">{MONEY_LABEL[job.kind]}</dt>
                <dd className="num text-lg font-semibold">
                  {formatMoney({ amount: plan.data.money, currency: 'NGN' })}
                </dd>
              </div>
            ) : null}
          </dl>
          {kept.length ? (
            <div className="flex flex-col gap-1">
              <span className="font-medium">Kept because someone used them</span>
              <ScrollRegion label="Kept rows" className="max-h-40 overflow-y-auto">
                <ul className="text-sm text-text-2">
                  {kept.map((k) => (
                    <li key={k.row}>
                      <span className="num text-text-3">Row {k.row}</span> · {k.message}
                    </li>
                  ))}
                </ul>
              </ScrollRegion>
            </div>
          ) : null}
          {removed === 0 ? (
            <p className="text-am">
              Everything this import created has been used since. Nothing to undo.
            </p>
          ) : null}
        </div>
      ) : null}
    </ReasonDialog>
  )
}
