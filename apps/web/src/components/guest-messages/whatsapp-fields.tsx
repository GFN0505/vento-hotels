// The WhatsApp part of the Channels card: Meta phone number id, business account id, access token
// (sealed on the server and only ever shown as ••••last4) and the guest inbox's follow-up template
// (Stage 4 brick 6). Saved with the rest of the card.
import type { GuestMessageSettings } from '@vento/shared'
import { Field } from '@/components/ui/field'
import { StatusBadge } from '@/components/ui/status-badge'
import type { Form, Key } from './channels-card'
import { CONNECTION } from './connection'

// The follow-up template, as Meta last reported it.
const FOLLOW_UP_STATUS = {
  approved: 'Approved by Meta',
  pending: 'Waiting for Meta to approve it',
  rejected: 'Rejected by Meta: fix it in WhatsApp Manager',
  not_set_up: 'Not found in WhatsApp Manager yet',
} as const

type Props = {
  whatsapp: GuestMessageSettings['channels']['whatsapp']
  form: Form
  errors: Partial<Record<Key, string>>
  canWrite: boolean
  set: (key: Key) => (value: string) => void
}

export function WhatsAppFields({ whatsapp, form, errors, canWrite, set }: Props) {
  const connection = CONNECTION[whatsapp.status]
  return (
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
          Demo WhatsApp: messages are recorded on this server and never leave it. Enter your Meta
          details to send for real.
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
  )
}
