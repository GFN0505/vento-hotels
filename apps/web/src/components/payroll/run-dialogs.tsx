// The run's dialogs (spec: stage-5-payroll-run.md, "User flow" 2 and 6): Add a one-off line
// (person, addition or deduction, label, amount, reason), Discard draft (reason), Mark as paid
// (date and company bank account) and Days worked (brick 15, when attendance isn't used). Each sends the run's version, so a change made meanwhile is
// never overwritten.

import { useMutation } from '@tanstack/react-query'
import {
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  newId,
  type PayrollAdjustmentKind,
  type PayrollRunDetail,
} from '@vento/shared'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { PageNote } from '@/components/shell/page-link'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'
import { api } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useRunSaved } from './use-run-saved'

type Props = { run: PayrollRunDetail; onClose: () => void }

const KIND_OPTIONS = [
  { value: 'addition' as const, label: 'Addition' },
  { value: 'deduction' as const, label: 'Deduction' },
]

export function AddLineDialog({ run, onClose }: Props) {
  const saved = useRunSaved()
  // One key per open dialog: a double tap adds the line once.
  const [key] = useState(newId)
  const [employeeId, setEmployeeId] = useState(run.lines[0]?.employeeId ?? '')
  const [kind, setKind] = useState<PayrollAdjustmentKind>('addition')
  const [label, setLabel] = useState('')
  const [amount, setAmount] = useState('')
  const [taxable, setTaxable] = useState(true)
  const save = useMutation({
    mutationFn: (reason: string) =>
      api.payrollRuns.addLine({
        runId: run.id,
        version: run.version,
        employeeId,
        kind,
        label,
        amount,
        taxable: kind === 'addition' ? taxable : false,
        reason,
        idempotencyKey: key,
      }),
    onSuccess: () => {
      saved()
      toast.success('Line added')
      onClose()
    },
  })
  return (
    <ReasonDialog
      open
      title="Add a one-off line"
      description="For this month only, like overtime or a uniform deduction."
      label="Reason"
      confirmLabel="Add line"
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onConfirm={(reason) => save.mutate(reason)}
    >
      <SelectField
        label="Employee"
        value={employeeId}
        options={run.lines.map((l) => ({ value: l.employeeId, label: l.fullName }))}
        onChange={(event) => setEmployeeId(event.target.value)}
      />
      <Segmented label="Type" value={kind} options={KIND_OPTIONS} onChange={setKind} />
      <Field
        label="Label"
        value={label}
        maxLength={60}
        placeholder="Overtime"
        onChange={(event) => setLabel(event.target.value)}
        className="max-lg:h-11"
      />
      <Field
        label="Amount"
        inputMode="decimal"
        prefix="₦"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        className="num max-lg:h-11"
      />
      {kind === 'addition' ? (
        // biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it.
        <label className="flex min-h-11 items-center gap-2.5">
          <Checkbox checked={taxable} onChange={(event) => setTaxable(event.target.checked)} />
          <span>PAYE applies</span>
        </label>
      ) : null}
    </ReasonDialog>
  )
}

export function DiscardDialog({ run, onClose }: Props) {
  const saved = useRunSaved()
  const save = useMutation({
    mutationFn: (reason: string) =>
      api.payrollRuns.discard({ runId: run.id, version: run.version, reason }),
    onSuccess: () => {
      saved()
      toast.success(`${run.monthLabel} draft discarded`)
      onClose()
    },
  })
  return (
    <ReasonDialog
      open
      title={`Discard the ${run.monthLabel} draft`}
      description="Nothing is paid or posted. You can prepare the month again."
      label="Reason"
      confirmLabel="Discard draft"
      destructive
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onConfirm={(reason) => save.mutate(reason)}
    />
  )
}

export function PaidDialog({ run, onClose }: Props) {
  const saved = useRunSaved()
  const formId = useId()
  const [key] = useState(newId)
  const [paidOn, setPaidOn] = useState(() => calendarDateIn(DEFAULT_TIME_ZONE))
  const [bankAccountId, setBank] = useState(run.banks[0]?.id ?? '')
  const save = useMutation({
    mutationFn: () =>
      api.payrollRuns.markPaid({
        runId: run.id,
        version: run.version,
        paidOn,
        bankAccountId,
        idempotencyKey: key,
      }),
    onSuccess: () => {
      saved()
      toast.success(`${run.monthLabel} marked as paid`)
      onClose()
    },
  })
  return (
    <Dialog
      open
      onClose={() => (save.isPending ? undefined : onClose())}
      title="Mark as paid"
      description="When the bank paid the schedule. Payslips are emailed to everyone with an email."
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={save.isPending}
            disabled={!bankAccountId}
          >
            Mark as paid
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate()
        }}
      >
        {save.error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(save.error)}
          </p>
        ) : null}
        <Field
          label="Paid on"
          type="date"
          value={paidOn}
          onChange={(event) => setPaidOn(event.target.value || paidOn)}
          className="max-lg:h-11"
        />
        {run.banks.length === 0 ? (
          <p className="text-am">
            <PageNote
              page="payments"
              text="Add the company's naira bank account in Settings › Payments first."
              ask="Ask finance to add the company's naira bank account first."
              newTab
            />
          </p>
        ) : (
          <SelectField
            label="From"
            value={bankAccountId}
            options={run.banks.map((b) => ({ value: b.id, label: b.label }))}
            onChange={(event) => setBank(event.target.value)}
          />
        )}
      </form>
    </Dialog>
  )
}

export function DaysDialog({ run, employeeId, onClose }: Props & { employeeId: string }) {
  const saved = useRunSaved()
  const formId = useId()
  const line = run.lines.find((l) => l.employeeId === employeeId)
  // The month's length: the API refuses more days than it has.
  const monthDays = new Date(
    Date.UTC(Number(run.month.slice(0, 4)), Number(run.month.slice(5, 7)), 0),
  ).getUTCDate()
  const [days, setDays] = useState(String(line?.daysWorked ?? 0))
  const save = useMutation({
    mutationFn: () =>
      api.payrollRuns.setDays({
        runId: run.id,
        version: run.version,
        employeeId,
        days: Number(days),
      }),
    onSuccess: () => {
      saved()
      toast.success('Days saved')
      onClose()
    },
  })
  return (
    <Dialog
      open
      onClose={() => (save.isPending ? undefined : onClose())}
      title={`Days worked · ${line?.fullName ?? ''}`}
      description={`In ${run.monthLabel}. Casual pay and everyone's service charge share are worked out again.`}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={save.isPending}>
            Save days
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate()
        }}
      >
        {save.error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(save.error)}
          </p>
        ) : null}
        <Field
          label="Days worked"
          inputMode="numeric"
          type="number"
          min={0}
          max={monthDays}
          hint={`0 to ${monthDays}`}
          value={days}
          onChange={(event) => setDays(event.target.value.replace(/\D/g, ''))}
          className="num max-lg:h-11"
          data-autofocus
        />
      </form>
    </Dialog>
  )
}
