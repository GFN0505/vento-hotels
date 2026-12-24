// A group's status and its owners (decision 0052): suspend or reactivate the group, and help an
// owner back in (two-step off, a reset link, a new sign-in email). Every action asks for a reason
// and tells the owner by email.
import { api, orpc, problemText } from '@admin/lib/api'
import { dateTime } from '@admin/lib/format'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { GroupDetail, GroupOwner } from '@vento/shared/admin'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { StatusBadge } from '@/components/ui/status-badge'

const HINT =
  "Kept in Vento's activity. The group's audit log shows it, and the owner gets an email."

function useDone() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: orpc.groups.key() })
}

export function GroupStatus({ group }: { group: GroupDetail }) {
  const done = useDone()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string>()
  const suspended = group.suspension !== null
  const save = useMutation({
    mutationFn: (reason: string) =>
      (suspended ? api.groups.reactivate : api.groups.suspend)({
        organizationId: group.id,
        reason,
      }),
    onSuccess: async () => {
      toast.success(suspended ? `${group.name} is back on` : `${group.name} is suspended`)
      await done()
      setOpen(false)
    },
    onError: (failure) => setError(problemText(failure)),
  })
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      {group.suspension ? (
        <p className="flex flex-wrap items-center gap-2" role="status">
          <StatusBadge tone="amber">Suspended</StatusBadge>
          <span>
            Since {dateTime(group.suspension.at)} by {group.suspension.staffName} ·{' '}
            {group.suspension.reason}
          </span>
        </p>
      ) : (
        <p className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="emerald">Active</StatusBadge>
          <span className="text-text-2">Its hotels are open as usual.</span>
        </p>
      )}
      <Button
        variant={suspended ? 'primary' : 'danger'}
        onClick={() => {
          setError(undefined)
          setOpen(true)
        }}
      >
        {suspended ? 'Reactivate' : 'Suspend group'}
      </Button>
      <ReasonDialog
        open={open}
        title={suspended ? `Reactivate ${group.name}?` : `Suspend ${group.name}?`}
        description={
          suspended
            ? 'Everything comes back as it was, with the same modules.'
            : "Its staff can't use Vento, its booking sites close and no guest messages go out. Bookings from channels are held for review. Nothing is deleted."
        }
        label="Reason"
        hint={HINT}
        confirmLabel={suspended ? 'Reactivate' : 'Suspend group'}
        destructive={!suspended}
        pending={save.isPending}
        error={error}
        onConfirm={(reason) => save.mutate(reason)}
        onClose={() => setOpen(false)}
      />
    </Card>
  )
}

type Help = { owner: GroupOwner; kind: 'two_step' | 'reset' }

export function Owners({ group }: { group: GroupDetail }) {
  const done = useDone()
  const [help, setHelp] = useState<Help>()
  const [emailFor, setEmailFor] = useState<GroupOwner>()
  const [error, setError] = useState<string>()
  const save = useMutation({
    mutationFn: async (input: Help & { reason: string }): Promise<unknown> => {
      const body = { organizationId: group.id, userId: input.owner.userId, reason: input.reason }
      return input.kind === 'two_step'
        ? api.owners.turnOffTwoStep(body)
        : api.owners.sendPasswordReset(body)
    },
    onSuccess: async (_, input) => {
      toast.success(
        input.kind === 'two_step'
          ? `Two-step is off for ${input.owner.name}. They've been emailed.`
          : `Reset link sent to ${input.owner.email}`,
      )
      await done()
      setHelp(undefined)
    },
    onError: (failure) => setError(problemText(failure)),
  })
  const ask = (next: Help) => {
    setError(undefined)
    setHelp(next)
  }

  return (
    <section className="flex flex-col gap-3" aria-label="Owners">
      <h2 className="text-md font-semibold">Owners</h2>
      <p className="text-text-2">
        For an owner who can't sign in. Team members are helped by their owner, in Team.
      </p>
      {group.owners.length === 0 ? (
        <p className="text-text-2">This group has no owner yet.</p>
      ) : (
        <Card className="divide-y divide-border p-0">
          {group.owners.map((owner) => (
            <div
              key={owner.userId}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium">{owner.name}</span>
                <span className="text-[12px] text-text-2">
                  {owner.email}
                  {owner.emailConfirmed ? '' : ' · not confirmed yet'} · two-step{' '}
                  {owner.twoStep ? 'on' : 'off'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {owner.twoStep ? (
                  <Button
                    size="sm"
                    aria-label={`Turn off two-step for ${owner.name}`}
                    onClick={() => ask({ owner, kind: 'two_step' })}
                  >
                    Turn off two-step
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  aria-label={`Send reset link to ${owner.name}`}
                  onClick={() => ask({ owner, kind: 'reset' })}
                >
                  Send reset link
                </Button>
                <Button
                  size="sm"
                  aria-label={`Change email for ${owner.name}`}
                  onClick={() => setEmailFor(owner)}
                >
                  Change email
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}
      <ReasonDialog
        open={help !== undefined}
        title={
          help
            ? help.kind === 'two_step'
              ? `Turn off two-step for ${help.owner.name}?`
              : `Send ${help.owner.name} a password reset link?`
            : ''
        }
        description={
          help?.kind === 'two_step'
            ? "Their authenticator and backup codes stop working and they're signed out everywhere. They sign in with their password and set it up again. Do this only after you're sure it's them, for example by calling the number you have on file."
            : `The hotel app's own reset email goes to ${help?.owner.email ?? ''}. The link works for 30 minutes.`
        }
        label="Reason"
        hint={HINT}
        confirmLabel={help?.kind === 'two_step' ? 'Turn off two-step' : 'Send reset link'}
        destructive={help?.kind === 'two_step'}
        pending={save.isPending}
        error={error}
        onConfirm={(reason) => help && save.mutate({ ...help, reason })}
        onClose={() => setHelp(undefined)}
      />
      {emailFor ? (
        <ChangeEmailDialog group={group} owner={emailFor} onClose={() => setEmailFor(undefined)} />
      ) : null}
    </section>
  )
}

function ChangeEmailDialog({
  group,
  owner,
  onClose,
}: {
  group: GroupDetail
  owner: GroupOwner
  onClose: () => void
}) {
  const done = useDone()
  const [error, setError] = useState<string>()
  const save = useMutation({
    mutationFn: (input: { email: string; reason: string }) =>
      api.owners.changeEmail({ organizationId: group.id, userId: owner.userId, ...input }),
    onSuccess: async (result) => {
      if (result.confirmationSent) {
        toast.success(`Sign-in email changed. A confirmation went to ${result.email}`)
      } else {
        toast.warning(
          `Sign-in email changed, but the confirmation to ${result.email} didn't go out. Use Send reset link, or ask them to request one on the sign-in page.`,
        )
      }
      await done()
      onClose()
    },
    onError: (failure) => setError(problemText(failure)),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email')).trim()
    const reason = String(form.get('reason')).trim()
    if (!email.includes('@')) return setError('Enter an email like name@example.com.')
    if (reason.length < 3) return setError('Add a reason so the activity says why.')
    setError(undefined)
    save.mutate({ email, reason })
  }

  const formId = 'change-owner-email'
  return (
    <Dialog
      open
      onClose={() => {
        if (!save.isPending) onClose()
      }}
      title={`Change sign-in email for ${owner.name}`}
      description={`They're signed out everywhere and must confirm the new address before signing in. ${owner.email} is told about the change.`}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="danger" loading={save.isPending}>
            Change email
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {error}
          </p>
        ) : null}
        <Field label="New sign-in email" name="email" type="email" autoComplete="off" />
        <Field label="Reason" name="reason" hint={HINT} />
      </form>
    </Dialog>
  )
}
