// Shift times (spec: stage-5-rosters.md, "User flow" 4): the hotel's Morning, Afternoon and Night
// start and end times and the minutes of grace before a clock-in counts as late. HR and the GM
// (attendance.correct) change them; the change is audited and applies to every roster at the hotel.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type RosterSettings,
  SHIFT_KINDS,
  SHIFT_LABELS,
  type ShiftTimes,
  saveRosterSettingsSchema,
} from '@vento/shared'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

type Props = {
  open: boolean
  settings: RosterSettings
  onClose: () => void
  onSaved: () => void
}

export function ShiftTimesDialog({ open, settings, onClose, onSaved }: Props) {
  const formId = useId()
  const queryClient = useQueryClient()
  const [shifts, setShifts] = useState<ShiftTimes>(settings.shifts)
  const [grace, setGrace] = useState(String(settings.graceMinutes))
  const [problems, setProblems] = useState<Record<string, string>>({})
  useEffect(() => {
    if (open) {
      setShifts(settings.shifts)
      setGrace(String(settings.graceMinutes))
      setProblems({})
    }
  }, [open, settings])
  const save = useMutation({
    mutationFn: (input: Parameters<typeof api.rosters.saveSettings>[0]) =>
      api.rosters.saveSettings(input),
    onSuccess: (saved) => {
      queryClient.setQueryData(
        orpc.rosters.settings.queryKey({ input: { propertyId: saved.propertyId } }),
        saved,
      )
      toast.success('Shift times saved')
      onSaved()
      onClose()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = { propertyId: settings.propertyId, shifts, graceMinutes: grace }
    const parsed = saveRosterSettingsSchema.safeParse(input)
    if (!parsed.success) {
      const found: Record<string, string> = {}
      for (const issue of parsed.error.issues) found[issue.path.join('.')] ??= issue.message
      setProblems(found)
      return
    }
    setProblems({})
    save.mutate(parsed.data)
  }

  const set = (kind: keyof ShiftTimes, end: 'start' | 'end', value: string) =>
    setShifts((current) => ({ ...current, [kind]: { ...current[kind], [end]: value } }))

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!save.isPending) onClose()
      }}
      title="Shift times"
      description="For every roster at this hotel. A night shift ends the next morning."
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={save.isPending}>
            Save shift times
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="rs-page">
        {SHIFT_KINDS.map((kind) => (
          <fieldset key={kind} className="rs-times">
            <legend className="rs-strong">{SHIFT_LABELS[kind]}</legend>
            <Field
              label="Starts"
              type="time"
              value={shifts[kind].start}
              error={problems[`shifts.${kind}.start`]}
              onChange={(event) => set(kind, 'start', event.target.value)}
            />
            <Field
              label="Ends"
              type="time"
              value={shifts[kind].end}
              error={problems[`shifts.${kind}.end`]}
              onChange={(event) => set(kind, 'end', event.target.value)}
            />
          </fieldset>
        ))}
        <Field
          label="Late after"
          inputMode="numeric"
          suffix="minutes"
          value={grace}
          hint="Clock-ins within this many minutes of the start are on time."
          error={problems.graceMinutes}
          onChange={(event) => setGrace(event.target.value)}
        />
      </form>
    </Dialog>
  )
}
