// Archive account and Restore (spec: "Corporate accounts"): each with a reason (5–200 characters).
// Archiving is refused while the account owes or is owed anything, has an open folio or a booking
// to come; the server says which, in words.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AccountDetail } from '@vento/shared'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

export function ArchiveAccount({
  account,
  onDone,
}: {
  account: AccountDetail
  onDone: () => void
}) {
  const noteId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string>()
  const restoring = account.archived
  const run = useMutation({
    mutationFn: (reason: string) =>
      restoring
        ? api.corporate.restore({ accountId: account.id, reason })
        : api.corporate.archive({ accountId: account.id, reason }),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.corporate.key() })
      toast.success(restoring ? `${saved.name} restored` : `${saved.name} archived`)
      setAsking(false)
      onDone()
    },
    onError: (error) => setProblem(problemMessage(error)),
  })
  return (
    <section
      aria-labelledby={`${noteId}-title`}
      className="mt-6 flex flex-col items-start gap-2 rounded-lg border border-border p-4"
    >
      <h3 id={`${noteId}-title`} className={restoring ? 'font-semibold' : 'font-semibold text-ro'}>
        {restoring ? 'Restore account' : 'Archive account'}
      </h3>
      <p id={noteId} className="text-sm text-text-2">
        {restoring
          ? 'It can be picked on bookings again, with its rates and credit as they were.'
          : "It can't be picked on new bookings. Its invoices and statements stay readable, and you can restore it."}
      </p>
      <Button
        variant={restoring ? 'default' : 'danger'}
        className="max-lg:h-11"
        disabled={!online}
        aria-describedby={noteId}
        onClick={() => {
          setProblem(undefined)
          setAsking(true)
        }}
      >
        {restoring ? 'Restore' : 'Archive account'}
      </Button>
      <ReasonDialog
        open={asking}
        title={restoring ? `Restore ${account.name}?` : `Archive ${account.name}?`}
        label={restoring ? 'Reason for restoring' : 'Reason for archiving'}
        confirmLabel={restoring ? 'Restore' : 'Archive account'}
        destructive={!restoring}
        pending={run.isPending}
        error={problem}
        onClose={() => setAsking(false)}
        onConfirm={(reason) => {
          if (reason.length < 5) return setProblem('Say why, in a few words.')
          run.mutate(reason)
        }}
      />
    </section>
  )
}
