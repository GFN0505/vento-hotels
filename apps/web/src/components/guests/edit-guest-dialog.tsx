// Edit a guest's details with the existing correction rules: names, title and nationality as they
// are; phone and email start empty and keep what's on file unless typed (they're never sent to the
// device in full). Only changed fields are sent; the change is audited with masked values.
import { useMutation } from '@tanstack/react-query'
import {
  GUEST_TITLES,
  type GuestCorrections,
  type GuestProfile,
  guestCorrectionsSchema,
} from '@vento/shared'
import { type FormEvent, useId, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useCountries } from '@/components/reservations/use-countries'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { api } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'

const CONTACT_EDIT_HINT = 'Only front desk, GMs and the owner can change this. Ask your GM.'

type Props = {
  profile: GuestProfile
  onClose: () => void
  onSaved: (next: GuestProfile) => void
}

export function EditGuestDialog({ profile, onClose, onSaved }: Props) {
  const formId = useId()
  const titlesId = useId()
  const countries = useCountries()
  // Phone and email need `guest.edit` (privacy gaps); the API refuses them without it.
  const contactEditable = useMe().can('guest.edit')
  const [form, setForm] = useState({
    title: profile.title ?? '',
    firstName: profile.firstName,
    lastName: profile.lastName,
    phone: '',
    email: '',
    nationality: profile.nationality ?? '',
  })
  const [problems, setProblems] = useState<Record<string, string>>({})
  const options = useMemo(
    () => (countries ?? []).map((c) => ({ value: c.code, label: `${c.demonym} (${c.name})` })),
    [countries],
  )
  const save = useMutation({
    mutationFn: (corrections: GuestCorrections) =>
      api.guests.update({ id: profile.id, corrections }),
    onSuccess: (next) => {
      toast.success('Guest details saved')
      onSaved(next)
    },
  })
  const set = (patch: Partial<typeof form>) => setForm((now) => ({ ...now, ...patch }))

  function submit(event: FormEvent) {
    event.preventDefault()
    const changed: Record<string, string> = {}
    if (form.title.trim() !== (profile.title ?? '')) changed.title = form.title.trim()
    if (form.firstName.trim() !== profile.firstName) changed.firstName = form.firstName
    if (form.lastName.trim() !== profile.lastName) changed.lastName = form.lastName
    if (form.phone.trim()) changed.phone = form.phone
    if (form.email.trim()) changed.email = form.email
    if (form.nationality !== (profile.nationality ?? '')) changed.nationality = form.nationality
    if (Object.keys(changed).length === 0) return onClose()
    const parsed = guestCorrectionsSchema.safeParse(changed)
    if (!parsed.success) {
      const found: Record<string, string> = {}
      for (const issue of parsed.error.issues) found[String(issue.path[0])] ??= issue.message
      return setProblems(found)
    }
    setProblems({})
    save.mutate(parsed.data)
  }

  return (
    <Dialog
      open
      onClose={() => {
        if (!save.isPending) onClose()
      }}
      title="Edit guest"
      description="Changes show at every hotel of the group."
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {save.error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(save.error)}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-[100px_minmax(0,1fr)_minmax(0,1fr)]">
          <Field
            label="Title"
            list={titlesId}
            value={form.title}
            maxLength={20}
            error={problems.title}
            onChange={(event) => set({ title: event.target.value })}
            className="max-lg:h-11"
          />
          <datalist id={titlesId}>
            {GUEST_TITLES.map((title) => (
              <option key={title} value={title} />
            ))}
          </datalist>
          <Field
            label="First name"
            value={form.firstName}
            maxLength={60}
            autoComplete="off"
            error={problems.firstName}
            onChange={(event) => set({ firstName: event.target.value })}
            className="max-lg:h-11"
            data-autofocus
          />
          <Field
            label="Last name"
            value={form.lastName}
            maxLength={60}
            autoComplete="off"
            error={problems.lastName}
            onChange={(event) => set({ lastName: event.target.value })}
            className="max-lg:h-11"
          />
        </div>
        <Field
          label="Phone"
          type="tel"
          inputMode="tel"
          value={form.phone}
          maxLength={30}
          autoComplete="off"
          disabled={!contactEditable}
          hint={
            !contactEditable
              ? CONTACT_EDIT_HINT
              : profile.maskedPhone
                ? `Leave empty to keep ${profile.maskedPhone}`
                : 'With country code for foreign numbers, e.g. +44 7700 900123'
          }
          error={problems.phone}
          onChange={(event) => set({ phone: event.target.value })}
          className="max-lg:h-11"
        />
        <Field
          label="Email"
          type="email"
          value={form.email}
          maxLength={254}
          autoComplete="off"
          disabled={!contactEditable}
          hint={
            !contactEditable
              ? CONTACT_EDIT_HINT
              : profile.maskedEmail
                ? `Leave empty to keep ${profile.maskedEmail}`
                : undefined
          }
          error={problems.email}
          onChange={(event) => set({ email: event.target.value })}
          className="max-lg:h-11"
        />
        <Combobox
          label="Nationality"
          value={form.nationality}
          options={options}
          placeholder="Type a country"
          onChange={(nationality) => set({ nationality })}
        />
      </form>
    </Dialog>
  )
}
