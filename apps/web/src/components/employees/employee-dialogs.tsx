// The profile's dialogs (spec: stage-5-employees.md, "User flow" 3): Edit details, Change bank
// account (with a reason: it shows on the owner's report), Change pay from a date, Year to date,
// Signs in as, Mark as left (date and reason), Archive (reason) and Service charge (brick 15: shares
// or not, points, and whether pension and NHF apply). Each sends the employee's
// version, so a change made meanwhile is never overwritten.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  calendarDateIn,
  changeBankSchema,
  DEFAULT_TIME_ZONE,
  type EmployeeDetail,
  type Engagement,
  LEDGER_DEPARTMENT_LABELS,
  LEDGER_DEPARTMENTS,
  NIGERIAN_STATES,
} from '@vento/shared'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import type { EmployeeDialog } from './search'

type Props = {
  employee: EmployeeDetail
  dialog: EmployeeDialog | undefined
  onClose: () => void
}

const today = () => calendarDateIn(DEFAULT_TIME_ZONE)

// Saves through `run`, refreshes the employee and the list, and closes with a toast.
function useSave<T>(run: (input: T) => Promise<EmployeeDetail>, done: string, onClose: () => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: orpc.employees.key() })
      toast.success(done)
      onClose()
    },
  })
}

export function EmployeeDialogs({ employee, dialog, onClose }: Props) {
  if (dialog === 'bank') return <BankDialog employee={employee} onClose={onClose} />
  if (dialog === 'pay') return <PayDialog employee={employee} onClose={onClose} />
  if (dialog === 'ytd') return <YtdDialog employee={employee} onClose={onClose} />
  if (dialog === 'member') return <MemberDialog employee={employee} onClose={onClose} />
  if (dialog === 'left') return <LeftDialog employee={employee} onClose={onClose} />
  if (dialog === 'archive') return <ArchiveDialog employee={employee} onClose={onClose} />
  if (dialog === 'edit') return <EditDialog employee={employee} onClose={onClose} />
  if (dialog === 'share') return <ShareDialog employee={employee} onClose={onClose} />
  return null
}

function BankDialog({ employee, onClose }: { employee: EmployeeDetail; onClose: () => void }) {
  const current = employee.pay?.bank
  const [bank, setBank] = useState({
    bankName: current?.bankName ?? '',
    accountNumber: '',
    accountName: current?.accountName ?? employee.fullName,
  })
  const [problem, setProblem] = useState<string>()
  const save = useSave(
    (reason: string) =>
      api.employees.changeBank({
        employeeId: employee.id,
        version: employee.version,
        ...bank,
        reason,
      }),
    'Bank account changed',
    onClose,
  )
  return (
    <ReasonDialog
      open
      title="Change bank account"
      description={`${employee.fullName}'s pay goes to the new account. The change shows on the owner's report tomorrow.`}
      label="Reason"
      confirmLabel="Change bank account"
      pending={save.isPending}
      error={problem ?? (save.error ? problemMessage(save.error) : undefined)}
      onClose={onClose}
      onConfirm={(reason) => {
        const parsed = changeBankSchema.safeParse({
          employeeId: employee.id,
          version: employee.version,
          ...bank,
          reason,
        })
        if (!parsed.success) return setProblem(parsed.error.issues[0]?.message)
        setProblem(undefined)
        save.mutate(reason)
      }}
    >
      <Field
        label="Bank"
        value={bank.bankName}
        maxLength={60}
        onChange={(event) => setBank((b) => ({ ...b, bankName: event.target.value }))}
        className="max-lg:h-11"
      />
      <Field
        label="Account number"
        value={bank.accountNumber}
        inputMode="numeric"
        maxLength={13}
        hint="10 digits."
        onChange={(event) => setBank((b) => ({ ...b, accountNumber: event.target.value }))}
        className="num max-lg:h-11"
      />
      <Field
        label="Account name"
        value={bank.accountName}
        maxLength={120}
        onChange={(event) => setBank((b) => ({ ...b, accountName: event.target.value }))}
        className="max-lg:h-11"
      />
    </ReasonDialog>
  )
}

function LeftDialog({ employee, onClose }: { employee: EmployeeDetail; onClose: () => void }) {
  const [leftOn, setLeftOn] = useState(today())
  const save = useSave(
    (reason: string) =>
      api.employees.markLeft({
        employeeId: employee.id,
        version: employee.version,
        leftOn,
        reason,
      }),
    `${employee.fullName} marked as left`,
    onClose,
  )
  return (
    <ReasonDialog
      open
      title={`Mark ${employee.fullName} as left`}
      description="They stay in history and reports. Their record can't change after this."
      label="Reason"
      confirmLabel="Mark as left"
      destructive
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onConfirm={(reason) => save.mutate(reason)}
    >
      <Field
        label="Last day"
        type="date"
        value={leftOn}
        min={employee.startDate}
        onChange={(event) => setLeftOn(event.target.value || leftOn)}
        className="max-lg:h-11"
      />
    </ReasonDialog>
  )
}

function ArchiveDialog({ employee, onClose }: { employee: EmployeeDetail; onClose: () => void }) {
  const save = useSave(
    (reason: string) =>
      api.employees.archive({ employeeId: employee.id, version: employee.version, reason }),
    `${employee.fullName} archived`,
    onClose,
  )
  return (
    <ReasonDialog
      open
      title={`Archive ${employee.fullName}`}
      description="Archived employees leave the list. They stay in history and reports."
      label="Reason"
      confirmLabel="Archive"
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onConfirm={(reason) => save.mutate(reason)}
    />
  )
}

// A dialog with a form and Cancel / confirm, for the dialogs without a reason.
function FormDialog({
  title,
  description,
  confirmLabel,
  pending,
  error,
  onClose,
  onSubmit,
  children,
}: {
  title: string
  description?: string
  confirmLabel: string
  pending: boolean
  error: string | undefined
  onClose: () => void
  onSubmit: () => void
  children: ReactNode
}) {
  const formId = useId()
  return (
    <Dialog
      open
      onClose={() => (pending ? undefined : onClose())}
      title={title}
      description={description}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={pending}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        {error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {error}
          </p>
        ) : null}
        {children}
      </form>
    </Dialog>
  )
}

const ENGAGEMENT_OPTIONS = [
  { value: 'salaried' as const, label: 'Salaried' },
  { value: 'casual' as const, label: 'Casual' },
]

function PayDialog({ employee, onClose }: { employee: EmployeeDetail; onClose: () => void }) {
  const options = useQuery(
    orpc.employees.options.queryOptions({ input: { employeeId: employee.id } }),
  )
  const [effectiveFrom, setFrom] = useState(today())
  const [reason, setReason] = useState('')
  // Pay from a past date changes what may already have been paid: the server asks why.
  const backdated = effectiveFrom < today()
  const [engagement, setEngagement] = useState<Engagement>(employee.engagement)
  const [dailyRate, setDailyRate] = useState(employee.pay?.dailyRate ?? '')
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries((employee.pay?.components ?? []).map((c) => [c.componentId, c.amount])),
  )
  const save = useSave(
    () =>
      api.employees.changePay({
        employeeId: employee.id,
        version: employee.version,
        effectiveFrom,
        engagement,
        dailyRate: engagement === 'casual' ? dailyRate : undefined,
        components: (options.data?.components ?? []).map((c) => ({
          componentId: c.id,
          amount: amounts[c.id] ?? '',
        })),
        reason: backdated ? reason : undefined,
      }),
    'Pay changed',
    onClose,
  )
  return (
    <FormDialog
      title="Change pay"
      description="The new amounts apply from the date. Earlier pay is kept."
      confirmLabel="Save"
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onSubmit={() => save.mutate(undefined)}
    >
      <Field
        label="From"
        type="date"
        value={effectiveFrom}
        min={employee.startDate}
        onChange={(event) => setFrom(event.target.value || effectiveFrom)}
        className="max-lg:h-11"
      />
      {backdated ? (
        <Field
          label="Reason"
          value={reason}
          maxLength={200}
          hint="The date is in the past, so say why."
          onChange={(event) => setReason(event.target.value)}
          className="max-lg:h-11"
        />
      ) : null}
      <Segmented
        label="Engagement"
        value={engagement}
        options={ENGAGEMENT_OPTIONS}
        onChange={setEngagement}
      />
      {engagement === 'casual' ? (
        <Field
          label="Daily rate"
          inputMode="decimal"
          value={dailyRate}
          onChange={(event) => setDailyRate(event.target.value)}
          className="num max-lg:h-11"
        />
      ) : (
        (options.data?.components ?? []).map((c) => (
          <Field
            key={c.id}
            label={`${c.name} a month`}
            inputMode="decimal"
            placeholder="Not paid"
            value={amounts[c.id] ?? ''}
            onChange={(event) => setAmounts((a) => ({ ...a, [c.id]: event.target.value }))}
            className="num max-lg:h-11"
          />
        ))
      )}
    </FormDialog>
  )
}

function YtdDialog({ employee, onClose }: { employee: EmployeeDetail; onClose: () => void }) {
  const year = Number(today().slice(0, 4))
  const had = employee.pay?.ytd.find((y) => y.taxYear === year)
  const [form, setForm] = useState({
    gross: had?.gross ?? '',
    paye: had?.paye ?? '',
    pension: had?.pension ?? '',
    months: String(had?.months ?? ''),
  })
  const save = useSave(
    () =>
      api.employees.setYtd({
        employeeId: employee.id,
        version: employee.version,
        taxYear: year,
        gross: form.gross,
        paye: form.paye,
        pension: form.pension,
        months: Number(form.months),
      }),
    'Year to date saved',
    onClose,
  )
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: event.target.value }))
  return (
    <FormDialog
      title={`Year to date · ${year}`}
      description="Pay and tax this year before Vento, for PAYE in payroll."
      confirmLabel="Save"
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onSubmit={() => save.mutate(undefined)}
    >
      <Field
        label="Gross pay"
        inputMode="decimal"
        value={form.gross}
        onChange={set('gross')}
        className="num max-lg:h-11"
      />
      <Field
        label="PAYE"
        inputMode="decimal"
        value={form.paye}
        onChange={set('paye')}
        className="num max-lg:h-11"
      />
      <Field
        label="Employee pension"
        inputMode="decimal"
        value={form.pension}
        onChange={set('pension')}
        className="num max-lg:h-11"
      />
      <Field
        label="Months"
        inputMode="numeric"
        hint="0 to 12."
        value={form.months}
        onChange={set('months')}
        className="num max-lg:h-11"
      />
    </FormDialog>
  )
}

function ShareDialog({ employee, onClose }: { employee: EmployeeDetail; onClose: () => void }) {
  const had = employee.shareTerms
  const [eligible, setEligible] = useState(had.serviceChargeEligible)
  const [points, setPoints] = useState(String(Number(had.serviceChargePoints)))
  const [pensionAndNhf, setPension] = useState(had.pensionAndNhf)
  const save = useSave(
    () =>
      api.employees.setShareTerms({
        employeeId: employee.id,
        version: employee.version,
        serviceChargeEligible: eligible,
        serviceChargePoints: points,
        pensionAndNhf,
      }),
    'Service charge saved',
    onClose,
  )
  return (
    <FormDialog
      title="Service charge and deductions"
      description="The next payroll run shares each hotel's service charge by points × days worked."
      confirmLabel="Save"
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onSubmit={() => save.mutate(undefined)}
    >
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it. */}
      <label className="flex min-h-11 items-center gap-2.5">
        <Checkbox checked={eligible} onChange={(event) => setEligible(event.target.checked)} />
        Shares service charge
      </label>
      <Field
        label="Points"
        inputMode="decimal"
        hint="1 for everyone gives equal shares; 0.5 to 10."
        value={points}
        disabled={!eligible}
        onChange={(event) => setPoints(event.target.value)}
        className="num max-lg:h-11"
      />
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it. */}
      <label className="flex min-h-11 items-center gap-2.5">
        <Checkbox checked={pensionAndNhf} onChange={(event) => setPension(event.target.checked)} />
        Pension and NHF apply
      </label>
    </FormDialog>
  )
}

function MemberDialog({ employee, onClose }: { employee: EmployeeDetail; onClose: () => void }) {
  const options = useQuery(
    orpc.employees.options.queryOptions({ input: { employeeId: employee.id } }),
  )
  const [memberId, setMemberId] = useState(employee.member?.id ?? '')
  const save = useSave(
    () =>
      api.employees.linkMember({
        employeeId: employee.id,
        version: employee.version,
        memberId: memberId || null,
      }),
    'Saved',
    onClose,
  )
  return (
    <FormDialog
      title="Signs in as"
      description="The member this person signs in to Vento as, if any."
      confirmLabel="Save"
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onSubmit={() => save.mutate(undefined)}
    >
      <SelectField
        label="Member"
        value={memberId}
        options={[
          { value: '', label: "Doesn't sign in" },
          ...(options.data?.members ?? [])
            .filter((m) => !m.linked)
            .map((m) => ({ value: m.id, label: m.name })),
        ]}
        onChange={(event) => setMemberId(event.target.value)}
      />
    </FormDialog>
  )
}

const DEPARTMENTS = LEDGER_DEPARTMENTS.map((d) => ({
  value: d,
  label: LEDGER_DEPARTMENT_LABELS[d],
}))
const STATES = [
  { value: '', label: 'Not given' },
  ...NIGERIAN_STATES.map((s) => ({ value: s, label: s })),
]

function EditDialog({ employee, onClose }: { employee: EmployeeDetail; onClose: () => void }) {
  const options = useQuery(
    orpc.employees.options.queryOptions({ input: { employeeId: employee.id } }),
  )
  const [form, setForm] = useState({
    fullName: employee.fullName,
    // Never the number on file (D54): blank keeps it.
    phone: '',
    email: employee.email ?? '',
    department: employee.department,
    jobTitle: employee.jobTitle,
    startDate: employee.startDate,
    stateOfResidence: employee.stateOfResidence ?? '',
    propertyIds: employee.hotels.map((h) => h.id),
  })
  const company = options.data?.companies.find((c) => c.id === employee.entity.id)
  const save = useSave(
    () =>
      api.employees.update({
        employeeId: employee.id,
        version: employee.version,
        entityId: employee.entity.id,
        ...form,
        phone: form.phone.trim() || undefined,
        email: form.email || undefined,
      }),
    'Changes saved',
    onClose,
  )
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  return (
    <FormDialog
      title={`Edit ${employee.fullName}`}
      confirmLabel="Save changes"
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onSubmit={() => save.mutate(undefined)}
    >
      <Field
        label="Full name"
        value={form.fullName}
        maxLength={120}
        onChange={(e) => set({ fullName: e.target.value })}
        className="max-lg:h-11"
      />
      <Field
        label="Phone"
        type="tel"
        value={form.phone}
        hint={`Leave blank to keep ${employee.maskedPhone}`}
        onChange={(e) => set({ phone: e.target.value })}
        className="max-lg:h-11"
      />
      <Field
        label="Email"
        type="email"
        value={form.email}
        onChange={(e) => set({ email: e.target.value })}
        className="max-lg:h-11"
      />
      <SelectField
        label="Department"
        value={form.department}
        options={DEPARTMENTS}
        onChange={(e) => set({ department: e.target.value as typeof form.department })}
      />
      <Field
        label="Job"
        value={form.jobTitle}
        maxLength={80}
        onChange={(e) => set({ jobTitle: e.target.value })}
        className="max-lg:h-11"
      />
      <Field
        label="Start date"
        type="date"
        value={form.startDate}
        onChange={(e) => set({ startDate: e.target.value || form.startDate })}
        className="max-lg:h-11"
      />
      <SelectField
        label="State of residence"
        value={form.stateOfResidence}
        options={STATES}
        onChange={(e) => set({ stateOfResidence: e.target.value })}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium text-text-2">Hotels</legend>
        {(company?.hotels ?? employee.hotels).map((hotel) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it.
          <label key={hotel.id} className="flex min-h-11 items-center gap-2.5">
            <Checkbox
              checked={form.propertyIds.includes(hotel.id)}
              onChange={(event) =>
                set({
                  propertyIds: event.target.checked
                    ? [...form.propertyIds, hotel.id]
                    : form.propertyIds.filter((id) => id !== hotel.id),
                })
              }
            />
            {hotel.name}
          </label>
        ))}
      </fieldset>
    </FormDialog>
  )
}
