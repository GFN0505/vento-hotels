// The Channels card (spec flow 2): who replies get to, the SMS sender ID (shown; the Vento team sets
// it after Termii registers it), the review link and the
// hotel's WhatsApp (Meta phone number id, business account id, access token — sealed on the server
// and only ever shown as ••••last4), with Check connection. Demo WhatsApp on local servers only.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type GuestMessageSettings,
  saveGuestMessageChannelsSchema,
  type WhatsAppConnectionStatus,
} from '@vento/shared'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { errorData, problemMessage } from '@/lib/errors'

type Form = {
  replyTo: string
  reviewLink: string
  whatsappPhoneNumberId: string
  whatsappBusinessAccountId: string
  whatsappToken: string
  whatsappFollowUpTemplate: string
  whatsappFollowUpLanguage: string
}
type Key = keyof Form

const formOf = (s: GuestMessageSettings): Form => ({
  replyTo: s.channels.replyTo ?? '',
  reviewLink: s.channels.reviewLink ?? '',
  whatsappPhoneNumberId: s.channels.whatsapp.demo ? '' : (s.channels.whatsapp.phoneNumberId ?? ''),
  whatsappBusinessAccountId: s.channels.whatsapp.demo
    ? ''
    : (s.channels.whatsapp.businessAccountId ?? ''),
  whatsappToken: '',
  whatsappFollowUpTemplate: s.channels.whatsapp.followUp.name,
  whatsappFollowUpLanguage: s.channels.whatsapp.followUp.language,
})

// The guest inbox's follow-up template, as Meta last reported it (Stage 4 brick 6).
const FOLLOW_UP_STATUS = {
  approved: 'Approved by Meta',
  pending: 'Waiting for Meta to approve it',
  rejected: 'Rejected by Meta: fix it in WhatsApp Manager',
  not_set_up: 'Not found in WhatsApp Manager yet',
} as const

const CONNECTION: Record<
  WhatsAppConnectionStatus,
  { tone: 'emerald' | 'rose' | 'slate'; label: string }
> = {
  connected: { tone: 'emerald', label: 'Connected' },
  failed: { tone: 'rose', label: 'Not connected' },
  not_set_up: { tone: 'slate', label: 'Not set up' },
}

type Props = { settings: GuestMessageSettings; canWrite: boolean }

export function ChannelsCard({ settings, canWrite }: Props) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => formOf(settings))
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({})
  const set = (key: Key) => (value: string) => setForm((f) => ({ ...f, [key]: value }))
  const whatsapp = settings.channels.whatsapp
  const propertyId = settings.propertyId
  const store = (next: GuestMessageSettings) => {
    queryClient.setQueryData(orpc.guestMessages.settings.queryKey({ input: { propertyId } }), next)
    setForm(formOf(next))
  }

  const save = useMutation(
    orpc.guestMessages.saveChannels.mutationOptions({
      onSuccess: (next) => {
        store(next)
        toast.success('Channels saved')
      },
      onError: (error) => {
        const field = errorData(error).field
        if (typeof field === 'string' && field in form) {
          setErrors({ [field]: problemMessage(error) })
          return
        }
        toast.error(problemMessage(error))
      },
    }),
  )
  const check = useMutation(
    orpc.guestMessages.checkWhatsApp.mutationOptions({
      onSuccess: (next) => {
        store(next)
        if (next.channels.whatsapp.status === 'connected') toast.success('WhatsApp is connected')
        else toast.error(next.channels.whatsapp.problem ?? 'WhatsApp isn’t connected')
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  const demo = useMutation(
    orpc.guestMessages.useDemoWhatsApp.mutationOptions({
      onSuccess: (next) => {
        store(next)
        toast.success('Demo WhatsApp connected')
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )

  function submit(event: FormEvent) {
    event.preventDefault()
    const { replyTo, ...rest } = form
    const input = { propertyId, ...rest, ...(replyTo.trim() ? { replyTo } : {}) }
    const parsed = saveGuestMessageChannelsSchema.safeParse(input)
    if (!parsed.success) {
      const found: Partial<Record<Key, string>> = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as Key
        found[key] ??= issue.message
      }
      setErrors(found)
      return
    }
    setErrors({})
    save.mutate(input)
  }

  const connection = CONNECTION[whatsapp.status]
  return (
    <Card className="flex flex-col">
      <form onSubmit={submit} noValidate className="flex flex-col gap-5 p-5">
        <div>
          <h2 className="text-md font-semibold">Channels</h2>
          <p className="text-sm text-text-2">
            Email comes from “{settings.hotelName}” at {settings.channels.emailFrom}.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Guests’ replies go to"
            type="email"
            autoComplete="off"
            value={form.replyTo}
            readOnly={!canWrite}
            error={errors.replyTo}
            hint="Your front desk’s email."
            onChange={(event) => set('replyTo')(event.currentTarget.value)}
          />
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">SMS sender ID</span>
            <span className="flex h-11 items-center rounded-sm bg-surface-2 px-2.5 text-text lg:h-10">
              {settings.channels.smsSenderId}
            </span>
            <span className="text-sm text-text-2">
              Vento sets your own once Termii has registered it. Ask us.
            </span>
          </div>
        </div>
        <Field
          label="Review link"
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder="https://g.page/r/…/review"
          value={form.reviewLink}
          readOnly={!canWrite}
          error={errors.reviewLink}
          hint="Google, TripAdvisor or Booking.com. Review requests wait for it."
          onChange={(event) => set('reviewLink')(event.currentTarget.value)}
        />

        <div className="flex flex-col gap-4 border-t border-border pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">WhatsApp</h3>
            <StatusBadge tone={connection.tone}>
              {connection.label}
              {whatsapp.status === 'connected' && whatsapp.displayPhone
                ? ` · ${whatsapp.displayPhone}`
                : ''}
            </StatusBadge>
          </div>
          {whatsapp.problem && whatsapp.status !== 'connected' ? (
            <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
              {whatsapp.problem}
            </p>
          ) : null}
          {whatsapp.demo ? (
            <p className="text-sm text-text-2">
              Demo WhatsApp: messages are recorded on this server and never leave it. Enter your
              Meta details to send for real.
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Phone number id"
              inputMode="numeric"
              autoComplete="off"
              value={form.whatsappPhoneNumberId}
              readOnly={!canWrite}
              error={errors.whatsappPhoneNumberId}
              hint="From WhatsApp Manager. Leave blank for no WhatsApp."
              onChange={(event) => set('whatsappPhoneNumberId')(event.currentTarget.value)}
            />
            <Field
              label="Business account id"
              inputMode="numeric"
              autoComplete="off"
              value={form.whatsappBusinessAccountId}
              readOnly={!canWrite}
              error={errors.whatsappBusinessAccountId}
              onChange={(event) => set('whatsappBusinessAccountId')(event.currentTarget.value)}
            />
          </div>
          <Field
            label="Access token"
            type="password"
            revealable
            autoComplete="off"
            value={form.whatsappToken}
            readOnly={!canWrite}
            error={errors.whatsappToken}
            placeholder={whatsapp.tokenHint ?? undefined}
            hint={
              whatsapp.tokenHint
                ? `Saved (${whatsapp.tokenHint}). Leave blank to keep it.`
                : 'A permanent token from Meta. Stored encrypted.'
            }
            onChange={(event) => set('whatsappToken')(event.currentTarget.value)}
          />
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px]">
            <Field
              label="Follow-up template"
              autoComplete="off"
              value={form.whatsappFollowUpTemplate}
              readOnly={!canWrite}
              error={errors.whatsappFollowUpTemplate}
              hint={`For guest inbox chats after 24 hours. ${FOLLOW_UP_STATUS[whatsapp.followUp.status]}.`}
              onChange={(event) => set('whatsappFollowUpTemplate')(event.currentTarget.value)}
            />
            <Field
              label="Language"
              autoComplete="off"
              value={form.whatsappFollowUpLanguage}
              readOnly={!canWrite}
              error={errors.whatsappFollowUpLanguage}
              onChange={(event) => set('whatsappFollowUpLanguage')(event.currentTarget.value)}
            />
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          {settings.demoAllowed && !whatsapp.demo ? (
            <Button
              className="max-lg:h-11"
              disabled={!canWrite}
              loading={demo.isPending}
              onClick={() => demo.mutate({ propertyId })}
            >
              Use Demo WhatsApp
            </Button>
          ) : null}
          {whatsapp.demo || whatsapp.phoneNumberId ? (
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
            Save channels
          </Button>
        </div>
      </form>
    </Card>
  )
}
