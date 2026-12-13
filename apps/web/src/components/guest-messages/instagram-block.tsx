// The Instagram block on the Channels card (Stage 4 brick 7, spec: "Connection"): the hotel's
// Instagram professional account id and access token (sealed on the server, only ever shown as
// ••••last4), saved on its own, then Check connection shows "@korahotels_vi". Demo Instagram on
// local servers only. Its DMs come into the Guest inbox.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type GuestMessageSettings, saveInstagramSchema } from '@vento/shared'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { errorData, problemMessage } from '@/lib/errors'
import { CONNECTION } from './connection'

type Form = { instagramAccountId: string; instagramToken: string }
type Key = keyof Form

const formOf = (s: GuestMessageSettings): Form => ({
  instagramAccountId: s.channels.instagram.demo ? '' : (s.channels.instagram.accountId ?? ''),
  instagramToken: '',
})

type Props = { settings: GuestMessageSettings; canWrite: boolean }

export function InstagramBlock({ settings, canWrite }: Props) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => formOf(settings))
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({})
  const instagram = settings.channels.instagram
  const headingId = useId()
  const propertyId = settings.propertyId
  const set = (key: Key) => (value: string) => setForm((f) => ({ ...f, [key]: value }))
  const store = (next: GuestMessageSettings) => {
    queryClient.setQueryData(orpc.guestMessages.settings.queryKey({ input: { propertyId } }), next)
    setForm(formOf(next))
  }
  const said = (next: GuestMessageSettings, done: string) => {
    store(next)
    if (next.channels.instagram.status === 'failed') {
      toast.error(next.channels.instagram.problem ?? 'Instagram isn’t connected')
    } else toast.success(done)
  }

  const save = useMutation(
    orpc.guestMessages.saveInstagram.mutationOptions({
      onSuccess: (next) => said(next, 'Instagram saved'),
      onError: (error) => {
        const field = errorData(error).field
        if (field === 'instagramAccountId' || field === 'instagramToken') {
          setErrors({ [field]: problemMessage(error) })
          return
        }
        toast.error(problemMessage(error))
      },
    }),
  )
  const check = useMutation(
    orpc.guestMessages.checkInstagram.mutationOptions({
      onSuccess: (next) => said(next, 'Instagram is connected'),
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  const demo = useMutation(
    orpc.guestMessages.useDemoInstagram.mutationOptions({
      onSuccess: (next) => said(next, 'Demo Instagram connected'),
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )

  function submit(event: FormEvent) {
    event.preventDefault()
    const input = { propertyId, ...form }
    const parsed = saveInstagramSchema.safeParse(input)
    if (!parsed.success) {
      const found: Partial<Record<Key, string>> = {}
      for (const issue of parsed.error.issues) found[issue.path[0] as Key] ??= issue.message
      setErrors(found)
      return
    }
    setErrors({})
    save.mutate(input)
  }

  const connection = CONNECTION[instagram.status]
  return (
    <form
      onSubmit={submit}
      noValidate
      aria-labelledby={headingId}
      className="flex flex-col gap-4 border-t border-border p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="font-semibold">
          Instagram
        </h3>
        <StatusBadge tone={connection.tone}>
          {connection.label}
          {instagram.status === 'connected' && instagram.username
            ? ` · @${instagram.username}`
            : ''}
        </StatusBadge>
      </div>
      {instagram.problem && instagram.status !== 'connected' ? (
        <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
          {instagram.problem}
        </p>
      ) : null}
      <p className="text-sm text-text-2">
        {instagram.demo
          ? 'Demo Instagram: messages are recorded on this server and never leave it. Enter your account to answer for real.'
          : instagram.status === 'not_set_up'
            ? 'Add your Instagram professional account id and an access token from Meta to answer Instagram messages in the Guest inbox.'
            : 'Instagram messages come into the Guest inbox.'}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Instagram account id"
          inputMode="numeric"
          autoComplete="off"
          value={form.instagramAccountId}
          readOnly={!canWrite}
          error={errors.instagramAccountId}
          hint="From Meta’s Instagram settings. Leave blank for no Instagram."
          onChange={(event) => set('instagramAccountId')(event.currentTarget.value)}
        />
        <Field
          label="Instagram access token"
          type="password"
          revealable
          autoComplete="off"
          value={form.instagramToken}
          readOnly={!canWrite}
          error={errors.instagramToken}
          placeholder={instagram.tokenHint ?? undefined}
          hint={
            instagram.tokenHint
              ? `Saved (${instagram.tokenHint}). Leave blank to keep it.`
              : 'A long-lived token from Meta. Stored encrypted.'
          }
          onChange={(event) => set('instagramToken')(event.currentTarget.value)}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {settings.demoAllowed && !instagram.demo ? (
          <Button
            className="max-lg:h-11"
            disabled={!canWrite}
            loading={demo.isPending}
            onClick={() => demo.mutate({ propertyId })}
          >
            Use Demo Instagram
          </Button>
        ) : null}
        {instagram.demo || instagram.accountId ? (
          <Button
            className="max-lg:h-11"
            disabled={!canWrite}
            loading={check.isPending}
            onClick={() => check.mutate({ propertyId })}
          >
            Check connection
          </Button>
        ) : null}
        <Button
          type="submit"
          variant="primary"
          className="max-lg:h-11"
          disabled={!canWrite}
          loading={save.isPending}
        >
          Save Instagram
        </Button>
      </div>
    </form>
  )
}
