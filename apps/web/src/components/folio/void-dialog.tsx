// Void (spec "Void and correction"): a reversal with a reason; a correction for an earlier
// business date; someone else's posting asks a manager (kind posting_void). Needs a connection.
import { useMutation } from '@tanstack/react-query'
import { dec, formatRateDate, newId, type PostingView, toAmount, VOID_REASONS } from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApprovalLine, CashApprovalPrompt, useCashApproval } from '@/components/cash/approval-flow'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { naira } from './format'
import { ReasonPills } from './reason-pills'

import { reasonOk, useRefresh } from './use-folio-refresh'

export function VoidDialog({
  posting,
  businessDate,
  timeZone,
  roomNumber,
  onClose,
}: {
  posting: PostingView
  businessDate: string
  timeZone: string
  roomNumber: string | null
  onClose: () => void
}) {
  const refresh = useRefresh()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const key = useRef(newId())
  const isPayment = posting.kind === 'payment' && posting.payment
  const correction =
    posting.actions.void === 'correct' || (posting.businessDate !== businessDate && !isPayment)
  const approval = useCashApproval(`${posting.id}:${reason.trim()}`)
  const voidPosting = useMutation(orpc.postings.void.mutationOptions())
  const voidPayment = useMutation(orpc.payments.void.mutationOptions())
  const pending = voidPosting.isPending || voidPayment.isPending
  const amount = naira(toAmount(dec(posting.gross).abs()))
  const what = isPayment ? 'payment' : posting.description
  const submit = async (approvalId?: string) => {
    if (!reasonOk(reason)) return setProblem('Add a reason.')
    setProblem(undefined)
    try {
      const body = {
        idempotencyKey: key.current,
        reason: reason.trim(),
        ...(approvalId ? { approvalId } : {}),
      }
      if (isPayment && posting.payment) {
        await voidPayment.mutateAsync({ ...body, paymentId: posting.payment.id })
      } else {
        await voidPosting.mutateAsync({ ...body, postingId: posting.id })
      }
      toast.success(
        isPayment ? 'Payment voided' : correction ? 'Charge corrected' : 'Charge voided',
      )
      refresh()
      onClose()
    } catch (error) {
      if (errorCode(error) === 'VOID_NEEDS_APPROVAL') return approval.ask()
      setProblem(problemMessage(error))
    }
  }
  const needsAsk = posting.actions.void === 'ask'
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${correction ? 'Correct' : 'Void'} ${amount} ${what}${roomNumber ? ` on Room ${roomNumber}` : ''}?`}
      description="It stays on the folio struck through, with the reversal, your name and reason."
      className="max-w-[560px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          {needsAsk && !approval.approvedId ? (
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={!reasonOk(reason)}
              onClick={() => (reasonOk(reason) ? approval.ask() : setProblem('Add a reason.'))}
            >
              Ask for approval
            </Button>
          ) : (
            <Button
              variant="danger"
              className="max-lg:h-11"
              loading={pending}
              onClick={() => void submit(approval.approvedId)}
            >
              {isPayment ? 'Void payment' : correction ? 'Correct charge' : 'Void charge'}
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {correction && !isPayment ? (
          <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
            Posted on {formatRateDate(posting.businessDate)}, before last night's audit. This is a
            correction.
          </p>
        ) : null}
        <ReasonPills reasons={VOID_REASONS} value={reason} onChange={setReason} error={problem} />
        {approval.view ? <ApprovalLine view={approval.view} timeZone={timeZone} /> : null}
      </div>
      <CashApprovalPrompt
        approval={approval}
        action={{ kind: 'posting_void', void: { postingId: posting.id, reason: reason.trim() } }}
        timeZone={timeZone}
        approveLabel={correction ? 'Approve correction' : 'Approve void'}
        onApproved={(view) => void submit(view.id)}
      />
    </Dialog>
  )
}
