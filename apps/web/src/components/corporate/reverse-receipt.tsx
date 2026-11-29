// Reverse receipt (spec: "Reverse receipt"): from the account's receipts or Cash › Matching's
// Matched row. The receipt is released with a reason (5–200 characters), the bank line goes back to
// the queue, and the owner sees it in tomorrow's report.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { newId } from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { naira, shortName } from './format'

type Props = {
  receiptId: string
  amount: string
  accountName: string
  onClose: () => void
}

export function ReverseReceipt({ receiptId, amount, accountName, onClose }: Props) {
  const client = useQueryClient()
  const key = useRef(newId())
  const [problem, setProblem] = useState<string>()
  const reverse = useMutation({
    mutationFn: (reason: string) =>
      api.cityLedger.reverseReceipt({ idempotencyKey: key.current, receiptId, reason }),
  })
  return (
    <ReasonDialog
      open
      title={`Reverse ${naira(amount)} received from ${accountName}?`}
      description={`The bank line goes back to Cash › Matching and ${shortName(accountName)} owes ${naira(amount)} more. Recorded with your name and reason; the owner sees it tomorrow.`}
      label="Reason for reversing"
      hint="5 to 200 characters. Recorded with your name."
      confirmLabel="Reverse receipt"
      destructive
      pending={reverse.isPending}
      error={problem}
      onClose={onClose}
      onConfirm={async (reason) => {
        if (reason.length < 5) return setProblem('Say why, in a few words.')
        try {
          await reverse.mutateAsync(reason)
          toast.success('Receipt reversed')
          for (const k of [orpc.corporate.key(), orpc.matching.key(), orpc.cityLedger.key()])
            void client.invalidateQueries({ queryKey: k })
          onClose()
        } catch (error) {
          setProblem(problemMessage(error))
        }
      }}
    />
  )
}
