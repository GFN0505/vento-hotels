// Clock-in PIN on an employee's page (spec: stage-5-rosters.md, "User flow" 5): HR sets or changes
// the 4 digits the person types on the hotel's clock-in screen. Never shown again once set; a locked
// PIN (three lockouts) needs a new one. Only with Rosters & attendance on and employee.manage.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { clockPinSchema, formatRateDate } from '@vento/shared'
import { KeyRound } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import './rosters.css'

type Props = { employeeId: string; name: string; online: boolean }

export function ClockPinCard({ employeeId, name, online }: Props) {
  const status = useQuery(orpc.clockPins.get.queryOptions({ input: { employeeId } }))
  const [open, setOpen] = useState(false)
  const data = status.data
  if (!data) return null
  const first = name.split(' ')[0] ?? name
  return (
    <Card>
      <div className="rs-section">
        <div className="rs-row">
          <h2 className="rs-grow">Clock-in PIN</h2>
          {data.needsReset ? (
            <StatusBadge tone="rose">Locked</StatusBadge>
          ) : data.locked ? (
            <StatusBadge tone="amber">Locked for 15 minutes</StatusBadge>
          ) : data.set ? (
            <StatusBadge tone="emerald">Set</StatusBadge>
          ) : (
            <StatusBadge tone="slate">Not set</StatusBadge>
          )}
          {data.canSet ? (
            <Button onClick={() => setOpen(true)} disabled={!online}>
              <KeyRound aria-hidden="true" />
              {data.set ? 'Change PIN' : 'Set PIN'}
            </Button>
          ) : null}
        </div>
        <p className="rs-muted">
          {data.needsReset
            ? `Too many wrong PINs. Set a new one and tell ${first}.`
            : data.set
              ? `${first} clocks in and out with it on this hotel's clock-in screen.${data.setByName && data.setAt ? ` Set by ${data.setByName} on ${formatRateDate(data.setAt.slice(0, 10), true)}.` : ''}`
              : `Set one so ${first} can clock in and out on the hotel's clock-in screen.`}
        </p>
      </div>
      <SetPinDialog
        open={open}
        employeeId={employeeId}
        first={first}
        onClose={() => setOpen(false)}
        onSaved={() => void status.refetch()}
      />
    </Card>
  )
}

function SetPinDialog({
  open,
  employeeId,
  first,
  onClose,
  onSaved,
}: {
  open: boolean
  employeeId: string
  first: string
  onClose: () => void
  onSaved: () => void
}) {
  const formId = useId()
  const queryClient = useQueryClient()
  const [pin, setPin] = useState('')
  const [problem, setProblem] = useState<string>()
  const save = useMutation({
    mutationFn: () => api.clockPins.set({ employeeId, pin }),
    onSuccess: (saved) => {
      queryClient.setQueryData(orpc.clockPins.get.queryKey({ input: { employeeId } }), saved)
      toast.success(`Clock-in PIN set. Tell ${first} in person.`)
      onSaved()
      close()
    },
    onError: (error) => setProblem(problemMessage(error)),
  })
  function close() {
    setPin('')
    setProblem(undefined)
    save.reset()
    onClose()
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsed = clockPinSchema.safeParse(pin)
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message)
      return
    }
    save.mutate()
  }
  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!save.isPending) close()
      }}
      title={`Clock-in PIN for ${first}`}
      description="4 digits, only for clocking in and out. Vento never shows it again."
      footer={
        <>
          <Button onClick={close} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={save.isPending}>
            Set PIN
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <Field
          label="New PIN"
          type="password"
          revealable
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          value={pin}
          error={problem}
          hint="Not 1234, 0000 or a repeat. Tell them in person."
          onChange={(event) => {
            setProblem(undefined)
            setPin(event.target.value.replace(/\D/g, ''))
          }}
          data-autofocus
        />
      </form>
    </Dialog>
  )
}
