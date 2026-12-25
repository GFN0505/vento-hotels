// How guests may book when the site asks for money (decision 0056): Reserve free beside the
// guarantee, until when a free room is held, how long a guarantee is refunded in full, and the busy
// dates that always need it. Saved with the Payment section.
import {
  freeHoursWords,
  type GuaranteeDates,
  type ReserveSettings,
  SITE_RESERVE_RULES,
} from '@vento/shared'
import { Plus, Trash2 } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'

type Props = {
  values: ReserveSettings
  onChange: (patch: Partial<ReserveSettings>) => void
  // The site asks for a deposit or full payment, so there is a guarantee to choose.
  asksForMoney: boolean
  canWrite: boolean
}

export function SiteReserve({ values, onChange, asksForMoney, canWrite }: Props) {
  const id = useId()
  const setDates = (index: number, patch: Partial<GuaranteeDates>) =>
    onChange({
      guaranteeDates: values.guaranteeDates.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    })
  return (
    <section
      aria-labelledby={`${id}-h`}
      className="flex flex-col gap-4 border-t border-border pt-4"
    >
      <h3 id={`${id}-h`} className="font-semibold">
        Holding rooms
      </h3>
      {asksForMoney ? (
        <div className="flex flex-col gap-1">
          <label
            htmlFor={`${id}-free`}
            className="flex min-h-11 cursor-pointer items-center gap-2.5 font-medium lg:min-h-0"
          >
            <Checkbox
              id={`${id}-free`}
              checked={values.freeReserve}
              disabled={!canWrite}
              aria-describedby={`${id}-free-help`}
              onChange={(event) => onChange({ freeReserve: event.currentTarget.checked })}
            />
            Also let guests reserve free
          </label>
          <p id={`${id}-free-help`} className="text-sm text-text-2">
            They pay nothing now and can cancel free. If they haven't arrived by the time below, the
            room goes back on sale.
          </p>
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Hold unpaid rooms until"
          value={values.releaseAt}
          disabled={!canWrite || (asksForMoney && !values.freeReserve)}
          hint="On the arrival day. Guests can say they'll be later."
          options={SITE_RESERVE_RULES.releaseChoices.map((time) => ({ value: time, label: time }))}
          onChange={(event) => onChange({ releaseAt: event.currentTarget.value })}
        />
        {asksForMoney ? (
          <SelectField
            label="Refund a paid booking in full until"
            value={String(values.guaranteeFreeHours)}
            disabled={!canWrite}
            hint="After that, the deposit is kept. For full payment, the first night."
            options={SITE_RESERVE_RULES.freeHoursChoices.map((hours) => ({
              value: String(hours),
              label: `${freeHoursWords(hours)} before check-in`,
            }))}
            onChange={(event) =>
              onChange({ guaranteeFreeHours: Number(event.currentTarget.value) })
            }
          />
        ) : null}
      </div>
      {asksForMoney && values.freeReserve ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">Busy dates that must be paid for</legend>
          <p className="text-sm text-text-2">
            Reserve free isn't offered for a stay with any of these nights, like Christmas.
          </p>
          {values.guaranteeDates.map((range, index) => (
            // Ranges have no id; they are only edited in place, added last or removed.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <div key={index} className="flex flex-wrap items-end gap-3">
              <div className="w-40">
                <Field
                  label="First night"
                  type="date"
                  value={range.from}
                  readOnly={!canWrite}
                  onChange={(event) => setDates(index, { from: event.currentTarget.value })}
                />
              </div>
              <div className="w-40">
                <Field
                  label="Last night"
                  type="date"
                  value={range.to}
                  min={range.from}
                  readOnly={!canWrite}
                  onChange={(event) => setDates(index, { to: event.currentTarget.value })}
                />
              </div>
              <Button
                className="max-lg:h-11"
                disabled={!canWrite}
                aria-label={`Remove busy dates ${index + 1}`}
                onClick={() =>
                  onChange({ guaranteeDates: values.guaranteeDates.filter((_, i) => i !== index) })
                }
              >
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </div>
          ))}
          {values.guaranteeDates.length < SITE_RESERVE_RULES.maxGuaranteeDates ? (
            <Button
              className="self-start max-lg:h-11"
              disabled={!canWrite}
              onClick={() =>
                onChange({ guaranteeDates: [...values.guaranteeDates, { from: '', to: '' }] })
              }
            >
              <Plus aria-hidden className="size-4" /> Add dates
            </Button>
          ) : null}
        </fieldset>
      ) : null}
    </section>
  )
}
