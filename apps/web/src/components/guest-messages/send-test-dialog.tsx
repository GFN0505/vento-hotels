// "Send me a test" (spec flow 1): the message with sample values to the signed-in person's own email
// (never a typed address), at most TEST_SENDS_PER_HOUR an hour. Test sends aren't in the log.
import { useMutation } from '@tanstack/react-query'
import {
  GUEST_MESSAGE_KIND_LABELS,
  type GuestMessageKind,
  TEST_SENDS_PER_HOUR,
} from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { orpc } from '@/lib/api'
import { authClient } from '@/lib/auth'
import { problemMessage } from '@/lib/errors'

type Props = { propertyId: string; kind: GuestMessageKind; onClose: () => void }

export function SendTestDialog({ propertyId, kind, onClose }: Props) {
  const session = authClient.useSession()
  const email = session.data?.user.email
  const [problems, setProblems] = useState<string[]>([])
  const send = useMutation(
    orpc.guestMessages.sendTest.mutationOptions({
      onSuccess: (result) => {
        setProblems(result.problems)
        if (result.sent.length > 0) {
          toast.success(`Test sent to ${email ?? 'your email'}`)
          onClose()
        }
      },
      onError: (error) => setProblems([problemMessage(error)]),
    }),
  )

  return (
    <Dialog
      open
      title={`Send me a test: ${GUEST_MESSAGE_KIND_LABELS[kind]}`}
      description="Sample guest details fill the placeholders. Test messages aren't in the log."
      onClose={() => {
        if (!send.isPending) onClose()
      }}
      footer={
        <>
          <Button onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={send.isPending}
            data-autofocus
            onClick={() => {
              setProblems([])
              send.mutate({ propertyId, kind })
            }}
          >
            Send test
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-text-2">
        {problems.length > 0 ? (
          <ul role="alert" className="flex flex-col gap-1 rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
        <p>
          It goes to your own email
          {email ? (
            <>
              , <span className="font-medium break-all text-text">{email}</span>
            </>
          ) : null}
          . Up to {TEST_SENDS_PER_HOUR} tests an hour.
        </p>
      </div>
    </Dialog>
  )
}
