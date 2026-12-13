// The Channels card (spec flow 2): who replies get to, the SMS sender ID (shown; the Vento team sets
// it after Termii registers it), the review link and the hotel's WhatsApp (whatsapp-fields.tsx),
// saved together, with Check connection; Demo WhatsApp on local servers only. Below them, the
// hotel's Instagram for the guest inbox (Stage 4 brick 7, instagram-block.tsx), saved on its own.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type GuestMessageSettings, saveGuestMessageChannelsSchema } from '@vento/shared'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { orpc } from '@/lib/api'
import { errorData, problemMessage } from '@/lib/errors'
import { InstagramBlock } from './instagram-block'
import { WhatsAppFields } from './whatsapp-fields'

export type Form = {
  replyTo: string
  reviewLink: string
  whatsappPhoneNumberId: string
  whatsappBusinessAccountId: string
  whatsappToken: string
  whatsappFollowUpTemplate: string
  whatsappFollowUpLanguage: string
}
export type Key = keyof Form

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

        <WhatsAppFields
          whatsapp={whatsapp}
          form={form}
          errors={errors}
          canWrite={canWrite}
          set={set}
        />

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
      <InstagramBlock settings={settings} canWrite={canWrite} />
    </Card>
  )
}
