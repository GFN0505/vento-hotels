// Settle to Acme Energy Ltd from the folio (spec: "Cancelled or no-show company stay"): the company
// folio's penalty goes to the city ledger with an invoice, under the same credit check as at
// check-out. Over the limit the server asks for a reason, and an approval unless the person may
// exceed it themselves.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CREDIT_REASONS, newId } from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApprovalPrompt } from '@/components/approvals/approval-prompt'
import { usePrintInvoice } from '@/components/corporate/print'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { api, orpc } from '@/lib/api'
import { errorCode, errorData, problemMessage } from '@/lib/errors'
import { naira } from './format'
import { ReasonPills } from './reason-pills'
import { useCreditApproval } from './use-credit-approval'

type Props = {
  folioId: string
  accountName: string
  balance: string
  timeZone: string
  onClose: () => void
}

export function SettleFolioDialog({ folioId, accountName, balance, timeZone, onClose }: Props) {
  const client = useQueryClient()
  const key = useRef(newId())
  const approval = useCreditApproval()
  const { print } = usePrintInvoice()
  const [lpo, setLpo] = useState('')
  const [reason, setReason] = useState('')
  // Set once the server says the settlement goes over the limit.
  const [over, setOver] = useState<{ message: string; canAsk: boolean }>()
  const [problem, setProblem] = useState<string>()
  const [prompt, setPrompt] = useState(false)
  const settle = useMutation({
    mutationFn: (approvalId?: string) =>
      api.cityLedger.settleFolio({
        idempotencyKey: key.current,
        folioId,
        ...(lpo.trim() ? { lpoNumber: lpo.trim() } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(approvalId ? { approvalId } : {}),
      }),
    onSuccess: (invoice) => {
      approval.used()
      for (const k of [orpc.folios.key(), orpc.corporate.key(), orpc.groups.key()])
        void client.invalidateQueries({ queryKey: k })
      toast.success(`Invoice ${invoice.number} to ${invoice.accountName}`, {
        action: { label: 'Print invoice', onClick: () => print(invoice.id) },
      })
      onClose()
    },
    onError: (error) => {
      const code = errorCode(error)
      if (code === 'CREDIT_LIMIT_EXCEEDED' || code === 'CREDIT_REASON_REQUIRED') {
        const canAsk = code === 'CREDIT_LIMIT_EXCEEDED' && errorData(error).canAsk !== false
        setOver({ message: problemMessage(error), canAsk })
        setProblem(undefined)
        key.current = newId()
        return
      }
      setProblem(problemMessage(error))
    },
  })
  const needReason = over && reason.trim().length < 3
  const approved = approval.asked?.status === 'approved' ? approval.asked.id : undefined
  const primary = !over
    ? `Settle ${naira(balance)} to ${accountName}`
    : over.canAsk && !approved
      ? approval.asked
        ? `Waiting for ${approval.asked.approverName}`
        : 'Ask for approval'
      : over.canAsk
        ? `Settle ${naira(balance)} to ${accountName}`
        : 'Settle over the limit'
  return (
    <Dialog
      open
      onClose={() => {
        if (settle.isPending) return
        approval.withdraw()
        onClose()
      }}
      title={`Settle ${naira(balance)} to ${accountName}?`}
      description={`The folio is settled and an invoice is issued to ${accountName}'s city ledger. It can't be undone here.`}
      className="max-w-[520px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button
            className="max-lg:h-11"
            onClick={() => {
              approval.withdraw()
              onClose()
            }}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-11"
            loading={settle.isPending}
            disabled={Boolean(needReason) || approval.asked?.status === 'pending'}
            onClick={() => {
              if (over?.canAsk && !approved) return setPrompt(true)
              settle.mutate(approved)
            }}
          >
            {primary}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problem}
          </p>
        ) : null}
        <Field
          label="LPO number (optional)"
          maxLength={30}
          value={lpo}
          hint="Printed on the invoice"
          onChange={(event) => setLpo(event.target.value)}
        />
        {over ? (
          <div className="flex flex-col gap-3 rounded-sm border border-ro-dot/40 bg-ro-bg p-3">
            <p role="alert" className="text-sm text-ro">
              {over.message}
            </p>
            <ReasonPills
              reasons={CREDIT_REASONS.filter((r) => r !== 'Other')}
              label="Reason"
              value={reason}
              onChange={setReason}
            />
          </div>
        ) : null}
      </div>
      {prompt ? (
        <ApprovalPrompt
          action={{
            kind: 'credit_limit',
            settlement: {
              idempotencyKey: approval.key,
              folioId,
              checkOut: false,
              reason: reason.trim(),
            },
          }}
          timeZone={timeZone}
          approveLabel="Approve and settle"
          onClose={() => setPrompt(false)}
          onApproved={(view) => {
            setPrompt(false)
            approval.hold(view)
            settle.mutate(view.id)
          }}
          onSent={(view) => {
            setPrompt(false)
            approval.hold(view)
            toast.success(`Sent to ${view.approver?.name ?? 'the manager'}`)
          }}
        />
      ) : null}
    </Dialog>
  )
}
