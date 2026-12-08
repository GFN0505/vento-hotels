// "Send me a test" (spec flow 1): the message with sample values to the person's own email and/or
// phone. Test sends aren't in the log; what didn't go is said in the dialog.
import { useMutation } from '@tanstack/react-query'
import {
  GUEST_MESSAGE_CHANNEL_LABELS,
  GUEST_MESSAGE_KIND_LABELS,
  type GuestMessageKind,
  sendTestMessageSchema,
} from '@vento/shared'
import { type FormEvent, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { orpc } from '@/lib/api'
import { authClient } from '@/lib/auth'
import { problemMessage } from '@/lib/errors'

type Props = { propertyId: string; kind: GuestMessageKind; onClose: () => void }

export function SendTestDialog({ propertyId, kind, onClose }: Props) {
  const session = authClient.useSession()
  const sessionEmail = session.data?.user.email ?? ''
  const [email, setEmail] = useState(sessionEmail)
  // The session may arrive after the dialog opens: fill the email once, unless typed over.
  useEffect(() => {
    if (sessionEmail) setEmail((typed) => typed || sessionEmail)
  }, [sessionEmail])
  const [phone, setPhone] = useState('')
  const [errors, setErrors] = useState<{ email?: string; phone?: string }>({})
  const [problems, setProblems] = useState<string[]>([])
  const send = useMutation(
    orpc.guestMessages.sendTest.mutationOptions({
      onSuccess: (result) => {
        setProblems(result.problems)
        if (result.sent.length > 0) {
          const how = result.sent.map((c) => GUEST_MESSAGE_CHANNEL_LABELS[c]).join(' and ')
          toast.success(`Test sent by ${how}`)
          if (result.problems.length === 0) onClose()
        }
      },
      onError: (error) => setProblems([problemMessage(error)]),
    }),
  )

  function submit(event: FormEvent) {
    event.preventDefault()
    const parsed = sendTestMessageSchema.safeParse({
      propertyId,
      kind,
      ...(email.trim() ? { email } : {}),
      ...(phone.trim() ? { phone } : {}),
    })
    if (!parsed.success) {
      const found: { email?: string; phone?: string } = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] === 'phone' ? 'phone' : 'email'
        found[key] ??= issue.message
      }
      setErrors(found)
      return
    }
    setErrors({})
    setProblems([])
    send.mutate(parsed.data)
  }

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
          <Button variant="primary" type="submit" form="send-test" loading={send.isPending}>
            Send test
          </Button>
        </>
      }
    >
      <form id="send-test" onSubmit={submit} noValidate className="flex flex-col gap-4">
        {problems.length > 0 ? (
          <ul role="alert" className="flex flex-col gap-1 rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
        <Field
          label="Your email"
          type="email"
          autoComplete="email"
          value={email}
          error={errors.email}
          onChange={(event) => setEmail(event.currentTarget.value)}
          data-autofocus
        />
        <Field
          label="Your phone (optional)"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={phone}
          error={errors.phone}
          hint="Gets the WhatsApp message, or the SMS if WhatsApp isn't connected."
          onChange={(event) => setPhone(event.currentTarget.value)}
        />
      </form>
    </Dialog>
  )
}
