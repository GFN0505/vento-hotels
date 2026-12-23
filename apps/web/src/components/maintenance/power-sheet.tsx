// Log today's readings (spec: docs/specs/stage-2-power-log.md): a business date from the editable
// window (today and 6 days back), grid hours, generator hours, solar kWh and, once the hotel has a
// generator, diesel used and added (price per litre and supplier with a delivery) and the tank dip;
// a note. A date already logged opens with its figures, and saving replaces them. On a phone it goes
// through the outbox (the plant room often has no signal), saved on the phone at once; on a
// computer it is saved online and a refusal shows here.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  addDays,
  dec,
  formatQuantity,
  formatRateDate,
  HOURS_PER_DAY,
  newId,
  POWER_NOTE_MAX,
  POWER_REASON_MIN,
  POWER_SAVED_OFFLINE,
  POWER_SUPPLIER_MAX,
  type PowerLog,
  powerSavedWords,
  type SavePowerLogInput,
  savePowerLogInputSchema,
} from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMediaQuery } from '@/lib/media'
import { isOnline, useOnline } from '@/offline/connection'
import { enqueue, flush } from '@/offline/outbox'
import { toastSavedOffline } from '@/offline/saved-toast'
import { dayLabel } from './power-model'

type Props = { log: PowerLog; date: string; memberId: string; onClose: () => void }

type Values = {
  gridHours: string
  generatorHours: string
  solarKwh: string
  dieselUsed: string
  dieselAdded: string
  pricePerLitre: string
  supplier: string
  dip: string
  note: string
  reason: string
}

// "11.0" → "11", "840.0" → "840": what a person would type.
const typed = (value: string | null) => (value === null ? '' : value.replace(/\.0$/, ''))

function valuesOn(log: PowerLog, date: string): Values {
  const day = log.days.find((d) => d.businessDate === date)
  return {
    gridHours: typed(day?.gridHours ?? null),
    generatorHours: typed(day?.generatorHours ?? null),
    solarKwh: typed(day?.solarKwh ?? null),
    dieselUsed: typed(day?.dieselUsed ?? null),
    dieselAdded: typed(day?.dieselAdded ?? null),
    pricePerLitre: day?.pricePerLitre ?? '',
    supplier: day?.supplier ?? '',
    dip: typed(day?.dip ?? null),
    note: day?.note ?? '',
    reason: '',
  }
}

const NUMBER = /^\d+(\.\d+)?$/
// "840" and "840.0" are the same figure; anything else compares as typed.
const sameFigure = (a: string, b: string) =>
  NUMBER.test(a.trim()) && NUMBER.test(b.trim())
    ? dec(a.trim()).eq(b.trim())
    : a.trim() === b.trim()

// A day already holding generator or diesel figures keeps showing them, even with no generator
// left (archived since): the sheet never sends zeros for fields it hid.
const hasDiesel = (log: PowerLog, date: string) => {
  const day = log.days.find((d) => d.businessDate === date)
  if (!day?.saved) return false
  const some = (v: string | null) => v !== null && dec(v).greaterThan(0)
  return (
    some(day.generatorHours) || some(day.dieselUsed) || some(day.dieselAdded) || day.dip !== null
  )
}

export function PowerSheet({ log, date: initial, memberId, onClose }: Props) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const phone = useMediaQuery('(max-width: 1023px)')
  const [date, setDate] = useState(initial)
  const [values, setValues] = useState<Values>(() => valuesOn(log, initial))
  // Once something is typed, switching the date keeps it (it never throws edits away).
  const [touched, setTouched] = useState(false)
  const [tried, setTried] = useState(false)
  const [sending, setSending] = useState(false)
  const generators = log.generators.length
  const capacity = log.generators.reduce((sum, g) => sum + g.tankLitres, 0)
  const day = log.days.find((d) => d.businessDate === date)
  const loaded = valuesOn(log, date)
  const diesel = generators > 0 || hasDiesel(log, date)
  const delivery = diesel && values.dieselAdded.trim() !== '' && Number(values.dieselAdded) > 0
  const changed = (key: keyof Values) => !sameFigure(values[key], loaded[key])
  // Night audit has closed the day: changing what its cost per occupied room rests on needs a reason.
  const needsReason =
    Boolean(day?.saved && day.closed) &&
    diesel &&
    (['dieselUsed', 'dieselAdded', 'pricePerLitre', 'dip'] as const).some(changed)

  const dates = Array.from({ length: 7 }, (_, i) => addDays(log.window.from, i)).reverse()
  const set = (key: keyof Values) => (event: { target: { value: string } }) => {
    setTouched(true)
    setValues((v) => ({ ...v, [key]: event.target.value }))
  }

  const input: SavePowerLogInput = {
    idempotencyKey: newId(),
    propertyId: log.hotel.id,
    businessDate: date,
    gridHours: values.gridHours.trim(),
    generatorHours: diesel ? values.generatorHours.trim() : '0',
    solarKwh: values.solarKwh.trim(),
    dieselUsed: diesel ? values.dieselUsed.trim() || '0' : '0',
    dieselAdded: diesel ? values.dieselAdded.trim() || '0' : '0',
    ...(delivery ? { pricePerLitre: values.pricePerLitre.trim() } : {}),
    ...(delivery && values.supplier.trim() ? { supplier: values.supplier.trim() } : {}),
    ...(diesel && values.dip.trim() ? { dip: values.dip.trim() } : {}),
    ...(values.note.trim() ? { note: values.note.trim() } : {}),
    ...(needsReason ? { reason: values.reason.trim() } : {}),
  }
  const parsed = savePowerLogInputSchema.safeParse(input)
  const problems: Partial<Record<keyof Values, string>> = {}
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as keyof Values
      if (key in values && !problems[key]) problems[key] = issue.message
    }
  }
  if (
    !problems.generatorHours &&
    diesel &&
    changed('generatorHours') &&
    NUMBER.test(values.generatorHours.trim()) &&
    dec(input.generatorHours).greaterThan(HOURS_PER_DAY * generators)
  ) {
    problems.generatorHours = `At most ${HOURS_PER_DAY * generators} hours with ${generators === 1 ? '1 generator' : `${generators} generators`}.`
  }
  if (
    !problems.dip &&
    changed('dip') &&
    NUMBER.test(values.dip.trim()) &&
    dec(values.dip.trim()).greaterThan(capacity)
  ) {
    problems.dip = `The tanks hold ${formatQuantity(String(capacity))} L in all.`
  }
  if (needsReason && !problems.reason && values.reason.trim().length < POWER_REASON_MIN) {
    problems.reason = 'Say why the closed day changes.'
  }
  const valid = Object.keys(problems).length === 0

  const save = useMutation({
    mutationFn: (ask: SavePowerLogInput) => api.powerLog.save(ask),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: orpc.powerLog.key() })
      if (saved.outcome === 'superseded') toast(saved.message ?? 'A later reading was kept.')
      else toast.success(powerSavedWords(formatRateDate(saved.businessDate, false)))
      onClose()
    },
  })

  const submit = async () => {
    setTried(true)
    if (!valid || sending || save.isPending) return
    if (!phone) {
      save.mutate(input)
      return
    }
    setSending(true)
    try {
      await enqueue({
        kind: 'powerLog.save',
        // The phone's time: a later reading saved elsewhere meanwhile still wins.
        input: { ...input, occurredAt: new Date().toISOString() },
        memberId,
        label: `Power log · ${formatRateDate(date, false)}`,
      })
    } finally {
      setSending(false)
    }
    // Online, the outbox's answer says "Saved the power log for 25 Nov".
    if (!isOnline()) toastSavedOffline(POWER_SAVED_OFFLINE)
    void flush()
    onClose()
  }

  const error = (key: keyof Values) => (tried ? problems[key] : undefined)
  const blocked = !phone && !online

  return (
    <Dialog
      open
      onClose={onClose}
      title="Log readings"
      description={log.hotel.name}
      className="max-w-[560px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2 max-sm:flex-col-reverse max-sm:items-stretch">
          {blocked ? (
            <span className="mr-auto text-sm text-text-2">Saving needs a connection.</span>
          ) : null}
          <Button variant="ghost" className="max-lg:h-12" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-12"
            loading={sending || save.isPending}
            disabled={blocked}
            onClick={() => void submit()}
          >
            Save
          </Button>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        {save.error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problemMessage(save.error)}
          </p>
        ) : null}
        <SelectField
          label="Business date"
          value={date}
          options={dates.map((d) => ({
            value: d,
            label: d === log.hotel.businessDate ? `${dayLabel(d)} (today)` : dayLabel(d),
          }))}
          onChange={(event) => {
            setDate(event.target.value)
            if (!touched) setValues(valuesOn(log, event.target.value))
            save.reset()
          }}
          hint={
            touched
              ? 'Your figures stay as typed. Saving a day again replaces its readings.'
              : 'Today and up to 6 days back. Saving a day again replaces its readings.'
          }
          className="max-lg:h-12"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Grid hours"
            inputMode="decimal"
            suffix="h"
            value={values.gridHours}
            onChange={set('gridHours')}
            error={error('gridHours')}
            className="max-lg:h-12"
          />
          {diesel ? (
            <Field
              label="Generator hours"
              hint="All generators together"
              inputMode="decimal"
              suffix="h"
              value={values.generatorHours}
              onChange={set('generatorHours')}
              error={error('generatorHours')}
              className="max-lg:h-12"
            />
          ) : null}
          <Field
            label="Solar"
            inputMode="decimal"
            suffix="kWh"
            value={values.solarKwh}
            onChange={set('solarKwh')}
            error={error('solarKwh')}
            className="max-lg:h-12"
          />
          {diesel ? (
            <>
              <Field
                label="Diesel used"
                inputMode="decimal"
                suffix="L"
                value={values.dieselUsed}
                onChange={set('dieselUsed')}
                error={error('dieselUsed')}
                className="max-lg:h-12"
              />
              <Field
                label="Diesel added"
                hint="A delivery today, else 0"
                inputMode="decimal"
                suffix="L"
                value={values.dieselAdded}
                onChange={set('dieselAdded')}
                error={error('dieselAdded')}
                className="max-lg:h-12"
              />
              {delivery ? (
                <>
                  <Field
                    label="Price per litre"
                    inputMode="decimal"
                    prefix="₦"
                    value={values.pricePerLitre}
                    onChange={set('pricePerLitre')}
                    error={error('pricePerLitre')}
                    className="max-lg:h-12"
                  />
                  <Field
                    label="Supplier (optional)"
                    maxLength={POWER_SUPPLIER_MAX}
                    value={values.supplier}
                    onChange={set('supplier')}
                    className="max-lg:h-12"
                  />
                </>
              ) : null}
              <Field
                label="Tank dip (optional)"
                hint="The level measured at the end of the day"
                inputMode="decimal"
                suffix="L"
                value={values.dip}
                onChange={set('dip')}
                error={error('dip')}
                className="max-lg:h-12"
              />
            </>
          ) : null}
        </div>
        {diesel ? null : (
          <p className="text-sm text-text-2">
            Diesel fields show once the hotel has a generator (Generators, under the log).
          </p>
        )}
        {needsReason ? (
          <Field
            label="Reason for the change"
            hint="Night audit has closed this day. The change shows on the owner's report."
            maxLength={POWER_NOTE_MAX}
            value={values.reason}
            onChange={set('reason')}
            error={tried ? problems.reason : undefined}
            className="max-lg:h-12"
          />
        ) : null}
        <Field
          label="Note (optional)"
          maxLength={POWER_NOTE_MAX}
          value={values.note}
          onChange={set('note')}
          className="max-lg:h-12"
        />
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  )
}
