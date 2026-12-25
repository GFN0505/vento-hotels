// Pay later (spec "Check-in needs the stay covered", decision 0037): the reason, then a GM or
// finance says yes with their PIN on this screen or from their inbox; someone with `stay.pay_later`
// goes ahead on their own permission. Shared by the check-in sheet, the walk-in and the extend flow.
// A request sent to an inbox is watched every 3 seconds and withdrawn if the screen goes.
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  type ApprovalActionInput,
  type ApprovalView,
  dec,
  firstNameOf,
  formatMoney,
  newId,
  PAY_LATER_PILLS,
} from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApprovalPrompt } from '@/components/approvals/approval-prompt'
import { ReasonPills } from '@/components/folio/reason-pills'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { orpc } from '@/lib/api'

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// What the save sends, once given.
export type PayLater = {
  reason: string
  approvalId?: string
  approverName?: string
  amount: string
}

// A request out to someone's inbox: watched until they answer.
export type PayLaterWaiting = { id: string; approverName: string; reason: string; amount: string }

export function usePayLaterWait(onApproved: (given: PayLater) => void) {
  const [waiting, setWaiting] = useState<PayLaterWaiting>()
  const cancel = useMutation(orpc.approvals.cancel.mutationOptions())
  const watched = useQuery({
    ...orpc.approvals.get.queryOptions({ input: { id: waiting?.id ?? '' } }),
    enabled: Boolean(waiting),
    refetchInterval: 3000,
    refetchOnWindowFocus: true,
    retry: false,
  })
  const approved = useRef(onApproved)
  approved.current = onApproved
  useEffect(() => {
    const view = watched.data
    if (!view || !waiting || view.id !== waiting.id || view.status === 'pending') return
    const name = view.approver?.name ?? waiting.approverName
    setWaiting(undefined)
    if (view.status === 'approved') {
      toast.success(`Pay later approved by ${name}`)
      approved.current({
        reason: waiting.reason,
        approvalId: view.id,
        approverName: name,
        amount: view.value,
      })
    } else if (view.status === 'declined') {
      toast.info(`${firstNameOf(name)} declined${view.comment ? `: ${view.comment}` : ''}`)
    } else {
      toast.info(
        `Your request to ${firstNameOf(name)} ${view.status === 'expired' ? 'expired' : 'was cancelled'}.`,
      )
    }
  }, [watched.data, waiting])
  return {
    waiting,
    hold: (view: ApprovalView, reason: string) =>
      setWaiting({
        id: view.id,
        approverName: view.approver?.name ?? 'the manager',
        reason,
        amount: view.value,
      }),
    withdraw: () => {
      if (!waiting) return
      cancel.mutate({ id: waiting.id, reason: 'discarded' })
      setWaiting(undefined)
    },
  }
}

// "Pay later ₦186,000.00?": the reason, then Pay later on one's own permission, or a manager asked.
export function PayLaterDialog({
  amount,
  own,
  actionFor,
  timeZone,
  ownLabel,
  takenNow,
  onGiven,
  onSent,
  onClose,
}: {
  amount: string
  // What is being taken now beside it (a walk-in's part payment), so the dialog says both.
  takenNow?: string | undefined
  // The person has `stay.pay_later`: no approver.
  own: boolean
  actionFor: (reason: string) => ApprovalActionInput
  timeZone: string
  // "Pay later and check in"
  ownLabel: string
  onGiven: (given: PayLater) => void
  onSent: (view: ApprovalView, reason: string) => void
  onClose: () => void
}) {
  const [reason, setReason] = useState('')
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string>()
  const key = useRef(newId())
  const ready = reason.trim().length >= 3
  const next = () => {
    if (!ready) return setProblem('Say why the stay isn’t covered.')
    if (own) return onGiven({ reason: reason.trim(), amount })
    key.current = newId()
    setAsking(true)
  }
  if (asking) {
    return (
      <ApprovalPrompt
        key={key.current}
        action={actionFor(reason.trim())}
        timeZone={timeZone}
        approveLabel="Approve Pay later"
        inboxLabel={(first) => `Send to ${first}`}
        onApproved={(view) => {
          toast.success(`Pay later approved by ${view.approver?.name ?? 'the manager'}`)
          onGiven({
            reason: reason.trim(),
            approvalId: view.id,
            approverName: view.approver?.name ?? '',
            amount: view.value,
          })
        }}
        onSent={(view) => onSent(view, reason.trim())}
        onClose={() => setAsking(false)}
      />
    )
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Pay later ${naira(amount)}?`}
      description={
        takenNow && dec(takenNow).greaterThan(0)
          ? `${naira(takenNow)} taken now · ${naira(amount)} paid later. Recorded with your name and shown in the owner's report.`
          : "Recorded with your name and shown in the owner's report."
      }
      footer={
        <div className="flex w-full flex-wrap justify-end gap-2 max-sm:flex-col-reverse">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" className="max-lg:h-11" onClick={next}>
            {own ? ownLabel : 'Ask a GM or finance'}
          </Button>
        </div>
      }
    >
      <ReasonPills
        label="Reason the stay isn't covered"
        reasons={PAY_LATER_PILLS}
        value={reason}
        onChange={(value) => {
          setReason(value)
          setProblem(undefined)
        }}
        error={problem}
      />
    </Dialog>
  )
}
