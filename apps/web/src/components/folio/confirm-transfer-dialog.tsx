// Confirm a desk transfer reached the account: a GM, finance or the owner, never the person who
// took it; anyone else asks (kind transfer_confirmation).
import { useMutation } from '@tanstack/react-query'
import { formatRateDate, newId } from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApprovalLine, CashApprovalPrompt, useCashApproval } from '@/components/cash/approval-flow'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { naira } from './format'

import { useRefresh } from './use-folio-refresh'

export function ConfirmTransferDialog({
  payment,
  guestName,
  mode,
  timeZone,
  onClose,
}: {
  payment: {
    paymentId: string
    amount: string
    reference: string | null
    byName: string
    businessDate: string
  }
  guestName: string
  mode: 'confirm' | 'ask'
  timeZone: string
  onClose: () => void
}) {
  const refresh = useRefresh()
  const key = useRef(newId())
  const [problem, setProblem] = useState<string>()
  const approval = useCashApproval(payment.paymentId)
  const confirm = useMutation(orpc.payments.confirmTransfer.mutationOptions())
  const submit = async (approvalId?: string) => {
    try {
      await confirm.mutateAsync({
        idempotencyKey: key.current,
        paymentId: payment.paymentId,
        ...(approvalId ? { approvalId } : {}),
      })
      toast.success('Transfer confirmed')
      refresh()
      onClose()
    } catch (error) {
      setProblem(problemMessage(error))
    }
  }
  const asked = approval.view?.status === 'pending'
  const answered = approval.view && approval.view.status !== 'pending'
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Confirm ${naira(payment.amount)} reached the account?`}
      description={`From ${guestName}${payment.reference ? ` · ref ${payment.reference}` : ''} · ${formatRateDate(payment.businessDate, false)} · taken by ${payment.byName}. Check your bank app or statement first.`}
      className="max-w-[560px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            {asked ? 'Close' : 'Cancel'}
          </Button>
          {mode === 'confirm' ? (
            <Button
              variant="primary"
              className="max-lg:h-11"
              loading={confirm.isPending}
              onClick={() => void submit()}
            >
              Confirm transfer received
            </Button>
          ) : !asked && !answered ? (
            <Button variant="primary" className="max-lg:h-11" onClick={approval.ask}>
              Ask to confirm
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problem}
          </p>
        ) : null}
        {mode === 'ask' ? (
          <p className="text-sm text-text-2">
            A GM, finance or the owner confirms it in their bank app: here with their PIN, or from
            their inbox. Never the person who took it.
          </p>
        ) : null}
        {approval.view ? <ApprovalLine view={approval.view} timeZone={timeZone} /> : null}
      </div>
      <CashApprovalPrompt
        approval={approval}
        action={{ kind: 'transfer_confirmation', transfer: { paymentId: payment.paymentId } }}
        timeZone={timeZone}
        approveLabel="Confirm transfer received"
        onApproved={(view) => void submit(view.id)}
      />
    </Dialog>
  )
}
