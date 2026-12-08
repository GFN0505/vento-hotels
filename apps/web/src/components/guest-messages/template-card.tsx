// One message's card on Guests › Messages › Templates (design MsgTemplates): on/off, the email
// subject and text, the SMS text with its parts, the WhatsApp template (fixed: Meta approves it) and
// a preview with sample values. Placeholder chips insert at the cursor of the last text touched.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  EMAIL_SUBJECT_MAX,
  EMAIL_TEXT_MAX,
  GUEST_MESSAGE_KIND_LABELS,
  GUEST_MESSAGE_PLACEHOLDERS,
  GUEST_MESSAGE_RULES,
  GUEST_MESSAGE_WHEN,
  type GuestMessageTemplateView,
  PLACEHOLDER_KEYS,
  type Placeholder,
  renderTemplate,
  SAMPLE_VALUES,
  SMS_TEXT_MAX,
  saveGuestMessageTemplateSchema,
  smsParts,
  WHATSAPP_TEMPLATE_STATUS_LABELS,
  type WhatsAppTemplateStatus,
} from '@vento/shared'
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { SendTestDialog } from './send-test-dialog'

type Texts = { emailSubject: string; emailText: string; smsText: string }
type Key = keyof Texts

const WHATSAPP_TONE: Record<WhatsAppTemplateStatus, 'emerald' | 'amber' | 'rose' | 'slate'> = {
  approved: 'emerald',
  pending: 'amber',
  rejected: 'rose',
  not_set_up: 'slate',
}

type Props = {
  propertyId: string
  template: GuestMessageTemplateView
  canWrite: boolean
}

export function TemplateCard({ propertyId, template, canWrite }: Props) {
  const queryClient = useQueryClient()
  const headingId = useId()
  const switchId = useId()
  const [on, setOn] = useState(template.on)
  const [texts, setTexts] = useState<Texts>({
    emailSubject: template.emailSubject,
    emailText: template.emailText,
    smsText: template.smsText,
  })
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({})
  const [testing, setTesting] = useState(false)
  const fields = useRef<Partial<Record<Key, HTMLInputElement | HTMLTextAreaElement | null>>>({})
  const lastField = useRef<Key>('emailText')
  const changed =
    on !== template.on ||
    texts.emailSubject !== template.emailSubject ||
    texts.emailText !== template.emailText ||
    texts.smsText !== template.smsText

  const save = useMutation(
    orpc.guestMessages.saveTemplate.mutationOptions({
      onSuccess: (settings) => {
        queryClient.setQueryData(
          orpc.guestMessages.settings.queryKey({ input: { propertyId } }),
          settings,
        )
        toast.success(`${GUEST_MESSAGE_KIND_LABELS[template.kind]} saved`)
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )

  function submit(event: FormEvent) {
    event.preventDefault()
    const parsed = saveGuestMessageTemplateSchema.safeParse({
      propertyId,
      kind: template.kind,
      on,
      ...texts,
    })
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
    save.mutate(parsed.data)
  }

  function insert(placeholder: Placeholder) {
    const key = lastField.current
    const field = fields.current[key]
    const token = `{${placeholder}}`
    const value = texts[key]
    const start = field?.selectionStart ?? value.length
    const end = field?.selectionEnd ?? value.length
    setTexts({ ...texts, [key]: value.slice(0, start) + token + value.slice(end) })
    requestAnimationFrame(() => {
      field?.focus()
      field?.setSelectionRange(start + token.length, start + token.length)
    })
  }

  const set = (key: Key) => (value: string) => {
    setTexts((t) => ({ ...t, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
  }
  const register = (key: Key) => ({
    ref: (el: HTMLInputElement | HTMLTextAreaElement | null) => {
      fields.current[key] = el
    },
    onFocus: () => {
      lastField.current = key
    },
  })
  const sms = smsParts(texts.smsText)
  const preview = renderTemplate(texts.smsText, SAMPLE_VALUES)

  return (
    <Card className="flex flex-col" aria-labelledby={headingId} role="region">
      <form onSubmit={submit} noValidate className="flex flex-col gap-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <h2 id={headingId} className="text-md font-semibold">
              {GUEST_MESSAGE_KIND_LABELS[template.kind]}
            </h2>
            <p className="text-sm text-text-2">{GUEST_MESSAGE_WHEN[template.kind]}</p>
          </div>
          <label htmlFor={switchId} className="flex cursor-pointer items-center gap-2.5">
            <Checkbox
              id={switchId}
              checked={on}
              disabled={!canWrite}
              onChange={(event) => setOn(event.currentTarget.checked)}
            />
            <span className="font-medium">{on ? 'On' : 'Off'}</span>
            <span className="sr-only">: send the {GUEST_MESSAGE_KIND_LABELS[template.kind]}</span>
          </label>
        </div>

        <TextInput
          label="Email subject"
          value={texts.emailSubject}
          max={EMAIL_SUBJECT_MAX}
          error={errors.emailSubject}
          readOnly={!canWrite}
          onChange={set('emailSubject')}
          {...register('emailSubject')}
        />
        <TextBox
          label="Email"
          value={texts.emailText}
          max={EMAIL_TEXT_MAX}
          rows={7}
          error={errors.emailText}
          readOnly={!canWrite}
          onChange={set('emailText')}
          {...register('emailText')}
        />
        <TextBox
          label="SMS"
          value={texts.smsText}
          max={SMS_TEXT_MAX}
          rows={3}
          error={errors.smsText}
          readOnly={!canWrite}
          onChange={set('smsText')}
          count={
            <span className={sms.parts > GUEST_MESSAGE_RULES.smsWarnParts ? 'text-am' : ''}>
              {sms.characters} characters · {sms.parts} {sms.parts === 1 ? 'SMS' : 'SMS parts'}
              {sms.parts > GUEST_MESSAGE_RULES.smsWarnParts ? ' · long, costs more' : ''}
            </span>
          }
          {...register('smsText')}
        />

        <fieldset className="flex flex-col gap-2" disabled={!canWrite}>
          <legend className="mb-2 text-sm font-medium text-text-2">
            Insert into the last text you touched
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {PLACEHOLDER_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => insert(key)}
                className="inline-flex h-11 items-center rounded-full border border-pri-line bg-pri-soft px-3 text-sm font-medium text-pri-ink hover:bg-pri-line disabled:opacity-50 lg:h-8"
              >
                {GUEST_MESSAGE_PLACEHOLDERS[key]}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-2 rounded-md bg-surface-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              WhatsApp <span className="font-normal text-text-2">· {template.whatsapp.name}</span>
            </h3>
            <StatusBadge tone={WHATSAPP_TONE[template.whatsapp.status]}>
              {WHATSAPP_TEMPLATE_STATUS_LABELS[template.whatsapp.status]}
            </StatusBadge>
          </div>
          <p className="text-sm whitespace-pre-line text-text-2">
            {renderTemplate(template.whatsapp.text, SAMPLE_VALUES)}
          </p>
          <p className="text-sm text-text-3">
            Meta approves WhatsApp texts, so this one is fixed. Your email and SMS texts are yours.
          </p>
        </div>

        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">SMS preview</h3>
          <p className="text-sm whitespace-pre-line text-text-2">{preview || '—'}</p>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Button className="max-lg:h-11" disabled={!canWrite} onClick={() => setTesting(true)}>
            Send me a test
          </Button>
          <Button
            type="submit"
            variant="primary"
            className="max-lg:h-11"
            loading={save.isPending}
            disabled={!canWrite || !changed}
          >
            Save
          </Button>
        </div>
      </form>
      {testing ? (
        <SendTestDialog
          propertyId={propertyId}
          kind={template.kind}
          onClose={() => setTesting(false)}
        />
      ) : null}
    </Card>
  )
}

type InputProps = {
  label: string
  value: string
  max: number
  error?: string | undefined
  readOnly: boolean
  onChange: (value: string) => void
  onFocus: () => void
  ref: (el: HTMLInputElement | HTMLTextAreaElement | null) => void
}

const CONTROL =
  'w-full rounded-sm border border-input bg-surface px-2.5 text-[16px] text-text focus:border-ring focus:ring-3 focus:ring-pri-line focus-visible:outline-none read-only:bg-surface-2 aria-invalid:border-ro-dot aria-invalid:ring-3 aria-invalid:ring-ro-bg lg:text-base'

function Message({
  id,
  error,
  count,
}: {
  id: string
  error?: string | undefined
  count: string | ReactNode
}) {
  return (
    <p id={id} className="flex justify-between gap-3 text-sm">
      <span className="text-ro">{error ?? ''}</span>
      <span className="num flex-none text-text-3">{count}</span>
    </p>
  )
}

function TextInput({ label, value, max, error, readOnly, onChange, onFocus, ref }: InputProps) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        ref={ref}
        value={value}
        maxLength={max}
        readOnly={readOnly}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-message`}
        onFocus={onFocus}
        onChange={(event) => onChange(event.currentTarget.value)}
        className={`${CONTROL} h-11 lg:h-10`}
      />
      <Message id={`${id}-message`} error={error} count={`${value.length}/${max}`} />
    </div>
  )
}

function TextBox({
  label,
  value,
  max,
  rows,
  error,
  readOnly,
  count,
  onChange,
  onFocus,
  ref,
}: InputProps & { rows: number; count?: ReactNode }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        ref={ref}
        rows={rows}
        value={value}
        maxLength={max}
        readOnly={readOnly}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-message`}
        onFocus={onFocus}
        onChange={(event) => onChange(event.currentTarget.value)}
        className={`${CONTROL} py-2`}
      />
      <Message id={`${id}-message`} error={error} count={count ?? `${value.length}/${max}`} />
    </div>
  )
}
