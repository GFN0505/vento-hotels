// A person's name and how to reach them (the guest rule: a phone or an email), for a group's contact
// and for naming one of its rooms. Checked on leaving a field, with the shared guest schema, so the
// messages are the booking sheet's.
import { type GuestFields, guestFieldsSchema } from '@vento/shared'
import { useState } from 'react'
import { Field } from '@/components/ui/field'

export type Contact = { firstName: string; lastName: string; phone: string; email: string }
export const EMPTY_CONTACT: Contact = { firstName: '', lastName: '', phone: '', email: '' }

type Problems = Partial<Record<keyof Contact, string>>

// The fields as the server takes them, or what to fix.
export function readContact(
  contact: Contact,
): { fields: GuestFields; problems: null } | { fields: null; problems: Problems } {
  const parsed = guestFieldsSchema.safeParse({
    firstName: contact.firstName,
    lastName: contact.lastName,
    ...(contact.phone.trim() ? { phone: contact.phone } : {}),
    ...(contact.email.trim() ? { email: contact.email } : {}),
  })
  if (parsed.success) return { fields: parsed.data, problems: null }
  const problems: Problems = {}
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as keyof Contact
    if (key && !problems[key]) problems[key] = issue.message
  }
  return { fields: null, problems }
}

export function ContactFields({
  value,
  onChange,
  tried,
}: {
  value: Contact
  onChange: (next: Contact) => void
  // After a submit (or leaving a field), problems show.
  tried: boolean
}) {
  // The fields left so far: each is checked when the person moves on from it.
  const [left, setLeft] = useState<ReadonlySet<keyof Contact>>(new Set())
  const leave = (key: keyof Contact) => setLeft((was) => new Set(was).add(key))
  const read = readContact(value)
  // "Phone or email" is one rule: with both empty it shows once both were left, or after a submit.
  const shown = (key: keyof Contact) => {
    const problem = read.problems?.[key]
    if (!problem || tried) return problem
    if (key === 'phone' && !value.phone.trim()) {
      return left.has('phone') && left.has('email') ? problem : undefined
    }
    return left.has(key) ? problem : undefined
  }
  const set = (patch: Partial<Contact>) => onChange({ ...value, ...patch })
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="First name"
          value={value.firstName}
          maxLength={60}
          autoComplete="off"
          error={shown('firstName')}
          onBlur={() => leave('firstName')}
          onChange={(event) => set({ firstName: event.target.value })}
          className="max-lg:h-11"
        />
        <Field
          label="Last name"
          value={value.lastName}
          maxLength={60}
          autoComplete="off"
          error={shown('lastName')}
          onBlur={() => leave('lastName')}
          onChange={(event) => set({ lastName: event.target.value })}
          className="max-lg:h-11"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Phone"
          type="tel"
          inputMode="tel"
          value={value.phone}
          maxLength={30}
          autoComplete="off"
          hint="e.g. 0803 555 0101, or +44 7700 900123"
          error={shown('phone')}
          onBlur={() => leave('phone')}
          onChange={(event) => set({ phone: event.target.value })}
          className="max-lg:h-11"
        />
        <Field
          label="Email"
          type="email"
          value={value.email}
          maxLength={254}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          error={shown('email')}
          onBlur={() => leave('email')}
          onChange={(event) => set({ email: event.target.value })}
          className="max-lg:h-11"
        />
      </div>
    </div>
  )
}
