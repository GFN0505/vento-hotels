// The guest's nationality on a registration. Not given for a guest who booked online (B6), so the
// desk picks it from their ID; it decides which other details the law asks for.
import { SelectField } from '@/components/ui/select-field'
import { useCountries } from '../reservations/use-countries'
import { type RegistrationForm, withNationality } from './registration-model'

export function NationalityField({
  id,
  form,
  error,
  onChange,
}: {
  id: string
  form: RegistrationForm
  error: string | undefined
  onChange: (form: RegistrationForm) => void
}) {
  const options = (useCountries() ?? []).map((c) => ({ value: c.code, label: c.demonym }))
  const fallback = form.nationality ? [{ value: form.nationality, label: form.nationality }] : []
  return (
    <SelectField
      id={id}
      label="Nationality"
      value={form.nationality}
      error={error}
      options={options.length ? options : fallback}
      {...(form.nationality
        ? {}
        : {
            placeholder: 'Choose a nationality',
            hint: "Not given when they booked. Check the guest's ID.",
          })}
      onChange={(event) => onChange(withNationality(form, event.target.value))}
    />
  )
}
