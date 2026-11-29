// Unmatch, Bring back and Undo import: a reason in the same dialog (5–200 characters), recorded
// with the person's name.
import { useMutation } from '@tanstack/react-query'
import { newId } from '@vento/shared'
import { type ReactNode, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { problemMessage } from '@/lib/errors'
import { useRefreshMatching } from './use-match'

type Props = {
  title: string
  description?: ReactNode
  label: string
  confirmLabel: string
  done: string
  children?: ReactNode
  run: (input: { idempotencyKey: string; reason: string }) => Promise<unknown>
  onClose: () => void
}

export function ReasonAction({
  title,
  description,
  label,
  confirmLabel,
  done,
  children,
  run,
  onClose,
}: Props) {
  const refresh = useRefreshMatching()
  const key = useRef(newId())
  const [problem, setProblem] = useState<string>()
  const mutation = useMutation({ mutationFn: run })
  return (
    <ReasonDialog
      open
      title={title}
      description={description}
      label={label}
      confirmLabel={confirmLabel}
      destructive
      pending={mutation.isPending}
      error={problem}
      onClose={onClose}
      onConfirm={async (reason) => {
        if (reason.length < 5) return setProblem('Add a reason.')
        try {
          await mutation.mutateAsync({ idempotencyKey: key.current, reason })
          toast.success(done)
          void refresh()
          onClose()
        } catch (error) {
          setProblem(problemMessage(error))
        }
      }}
    >
      {children}
    </ReasonDialog>
  )
}
