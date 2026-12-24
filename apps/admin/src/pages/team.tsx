// The Vento team: who has access, open invitations, Invite and Remove (each with a reason).

import { LoadError, Loading, PageTitle } from '@admin/components/page'
import { api, orpc, problemText } from '@admin/lib/api'
import { dateTime, day } from '@admin/lib/format'
import { TEAM_REASON_HINT } from '@admin/pages/group'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Team } from '@vento/shared/admin'
import { UserPlus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { StatusBadge } from '@/components/ui/status-badge'

type Staff = Team['staff'][number]
type Invite = Team['invitations'][number]

export function TeamPage() {
  const team = useQuery(orpc.team.get.queryOptions())
  const queryClient = useQueryClient()
  const [inviting, setInviting] = useState(false)
  const [removing, setRemoving] = useState<Staff>()
  const [withdrawing, setWithdrawing] = useState<Invite>()
  const [error, setError] = useState<string>()
  const refresh = () => queryClient.invalidateQueries({ queryKey: orpc.team.key() })

  const remove = useMutation({
    mutationFn: (input: { staffId: string; reason: string }) => api.team.remove(input),
    onSuccess: async () => {
      toast.success(`${removing?.name} was removed from the Vento team`)
      setRemoving(undefined)
      await refresh()
    },
    onError: (failure) => setError(problemText(failure)),
  })
  const withdraw = useMutation({
    mutationFn: (input: { invitationId: string; reason: string }) => api.team.withdraw(input),
    onSuccess: async () => {
      toast.success('Invitation withdrawn')
      setWithdrawing(undefined)
      await refresh()
    },
    onError: (failure) => setError(problemText(failure)),
  })

  return (
    <>
      <PageTitle
        title="Vento team"
        description="Everyone here can see every group and switch modules. Two-step sign-in is required."
        actions={
          <Button variant="primary" onClick={() => setInviting(true)}>
            <UserPlus className="size-4" aria-hidden="true" />
            Invite
          </Button>
        }
      />
      {team.isPending ? (
        <Loading />
      ) : team.isError ? (
        <LoadError error={team.error} onRetry={() => void team.refetch()} />
      ) : (
        <div className="flex flex-col gap-6">
          <Card className="divide-y divide-border p-0">
            {team.data.staff.map((person) => (
              <div
                key={person.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="font-medium">
                    {person.name}
                    {person.you ? <span className="text-text-3"> (you)</span> : null}
                  </span>
                  <span className="text-[12px] text-text-2">
                    {person.email} ·{' '}
                    {person.status === 'removed' && person.removedAt
                      ? `removed ${day(person.removedAt)}`
                      : `joined ${day(person.joinedAt)}`}
                  </span>
                </div>
                {person.status === 'removed' ? (
                  <StatusBadge tone="slate">Removed</StatusBadge>
                ) : person.you ? null : (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      setError(undefined)
                      setRemoving(person)
                    }}
                  >
                    Remove
                  </Button>
                )}
              </div>
            ))}
          </Card>
          {team.data.invitations.length > 0 ? (
            <section aria-label="Open invitations" className="flex flex-col gap-3">
              <h2 className="text-md font-semibold">Open invitations</h2>
              <Card className="divide-y divide-border p-0">
                {team.data.invitations.map((invite) => (
                  <div
                    key={invite.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="flex flex-col">
                      <span className="font-medium">{invite.name}</span>
                      <span className="text-[12px] text-text-2">
                        {invite.email} · link works until {dateTime(invite.expiresAt)}
                      </span>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => {
                        setError(undefined)
                        setWithdrawing(invite)
                      }}
                    >
                      Withdraw
                    </Button>
                  </div>
                ))}
              </Card>
            </section>
          ) : null}
        </div>
      )}
      <InviteDialog open={inviting} onClose={() => setInviting(false)} onDone={refresh} />
      <ReasonDialog
        open={removing !== undefined}
        title={`Remove ${removing?.name ?? ''} from the Vento team?`}
        description="Their account closes and they're signed out everywhere. Their name stays on past activity."
        label="Reason"
        hint={TEAM_REASON_HINT}
        confirmLabel={`Remove ${removing?.name.split(' ')[0] ?? ''}`}
        destructive
        pending={remove.isPending}
        error={error}
        onConfirm={(reason) => removing && remove.mutate({ staffId: removing.id, reason })}
        onClose={() => setRemoving(undefined)}
      />
      <ReasonDialog
        open={withdrawing !== undefined}
        title={`Withdraw the invitation to ${withdrawing?.name ?? ''}?`}
        description="The link stops working."
        label="Reason"
        hint={TEAM_REASON_HINT}
        confirmLabel="Withdraw invitation"
        pending={withdraw.isPending}
        error={error}
        onConfirm={(reason) =>
          withdrawing && withdraw.mutate({ invitationId: withdrawing.id, reason })
        }
        onClose={() => setWithdrawing(undefined)}
      />
    </>
  )
}

function InviteDialog({
  open,
  onClose,
  onDone,
}: {
  open: boolean
  onClose: () => void
  onDone: () => Promise<unknown>
}) {
  const [error, setError] = useState<string>()
  const invite = useMutation({
    mutationFn: (input: { name: string; email: string; reason: string }) => api.team.invite(input),
    onSuccess: async (_, input) => {
      toast.success(`Invitation sent to ${input.email}`)
      await onDone()
      onClose()
    },
    onError: (failure) => setError(problemText(failure)),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name')).trim()
    const email = String(form.get('email')).trim()
    const reason = String(form.get('reason')).trim()
    if (name.length < 2) return setError('Enter their name.')
    if (!email.includes('@')) return setError('Enter their email address.')
    if (reason.length < 3) return setError('Add a reason so the activity says why.')
    setError(undefined)
    invite.mutate({ name, email, reason })
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!invite.isPending) onClose()
      }}
      title="Invite to the Vento team"
      description="They get a link that works once, for 48 hours, to choose a password and set up two-step sign-in. Use their Vento email: hotel accounts can't be invited."
      footer={
        <>
          <Button onClick={onClose} disabled={invite.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="invite-staff" variant="primary" loading={invite.isPending}>
            Send invitation
          </Button>
        </>
      }
    >
      <form id="invite-staff" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {error}
          </p>
        ) : null}
        <Field label="Name" name="name" autoComplete="off" autoFocus />
        <Field label="Email" name="email" type="email" autoComplete="off" />
        <Field label="Reason" name="reason" hint={TEAM_REASON_HINT} maxLength={500} />
      </form>
    </Dialog>
  )
}
