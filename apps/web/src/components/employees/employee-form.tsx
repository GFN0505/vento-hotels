// Add employee (spec: stage-5-employees.md, "User flow" 2): one page. Who they are (staff number,
// name, phone, email), where they work (company, its hotels, department, job, start date), how
// they're paid (Salaried with a monthly amount per pay component, or Casual with a daily rate),
// their bank, pension and tax details, and optionally the member they sign in as. Pay, bank and
// statutory numbers only for `employee.pay_view`. Save is idempotent on the form's key.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  calendarDateIn,
  createEmployeeSchema,
  DEFAULT_TIME_ZONE,
  type EmployeeOptions,
  type Engagement,
  LEDGER_DEPARTMENT_LABELS,
  LEDGER_DEPARTMENTS,
  NIGERIAN_STATES,
  newId,
} from '@vento/shared'
import { ChevronLeft, UserPlus } from 'lucide-react'
import { type FormEvent, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { errorData, problemMessage } from '@/lib/errors'
import { focusFirstProblem } from '@/lib/forms'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { NEEDS_CONNECTION } from './format'

type Form = {
  staffNumber: string
  fullName: string
  phone: string
  email: string
  entityId: string
  propertyIds: string[]
  department: string
  jobTitle: string
  startDate: string
  engagement: Engagement
  dailyRate: string
  amounts: Record<string, string>
  bankName: string
  accountNumber: string
  accountName: string
  pfa: string
  pensionNumber: string
  taxId: string
  stateOfResidence: string
  nhfNumber: string
  memberId: string
}
type Problems = Partial<Record<string, string>>
const ORDER = [
  'staffNumber',
  'fullName',
  'phone',
  'email',
  'entityId',
  'propertyIds',
  'department',
  'jobTitle',
  'startDate',
  'dailyRate',
  'bankName',
  'accountNumber',
  'accountName',
  'pfa',
  'pensionNumber',
  'taxId',
  'stateOfResidence',
  'nhfNumber',
]

const DEPARTMENTS = [
  { value: '', label: 'Choose…' },
  ...LEDGER_DEPARTMENTS.map((d) => ({ value: d, label: LEDGER_DEPARTMENT_LABELS[d] })),
]
const STATES = [
  { value: '', label: 'Not given' },
  ...NIGERIAN_STATES.map((s) => ({ value: s, label: s })),
]
const ENGAGEMENT_OPTIONS = [
  { value: 'salaried' as const, label: 'Salaried' },
  { value: 'casual' as const, label: 'Casual' },
]

function startForm(options: EmployeeOptions, propertyId: string | undefined): Form {
  const company =
    options.companies.find((c) => c.hotels.some((h) => h.id === propertyId)) ?? options.companies[0]
  return {
    staffNumber: options.nextStaffNumber,
    fullName: '',
    phone: '',
    email: '',
    entityId: company?.id ?? '',
    propertyIds: propertyId && company?.hotels.some((h) => h.id === propertyId) ? [propertyId] : [],
    department: '',
    jobTitle: '',
    startDate: calendarDateIn(DEFAULT_TIME_ZONE),
    engagement: 'salaried',
    dailyRate: '',
    amounts: {},
    bankName: '',
    accountNumber: '',
    accountName: '',
    pfa: '',
    pensionNumber: '',
    taxId: '',
    stateOfResidence: 'Lagos',
    nhfNumber: '',
    memberId: '',
  }
}

function inputOf(form: Form, key: string, payView: boolean) {
  const pay = payView
    ? {
        dailyRate: form.engagement === 'casual' ? form.dailyRate : undefined,
        components:
          form.engagement === 'salaried'
            ? Object.entries(form.amounts).map(([componentId, amount]) => ({ componentId, amount }))
            : [],
        bankName: form.bankName,
        accountNumber: form.accountNumber,
        accountName: form.accountName,
        pfa: form.pfa,
        pensionNumber: form.pensionNumber,
        taxId: form.taxId,
        nhfNumber: form.nhfNumber,
      }
    : {}
  return {
    staffNumber: form.staffNumber,
    fullName: form.fullName,
    phone: form.phone,
    email: form.email || undefined,
    entityId: form.entityId,
    propertyIds: form.propertyIds,
    department: form.department as (typeof LEDGER_DEPARTMENTS)[number],
    jobTitle: form.jobTitle,
    startDate: form.startDate,
    engagement: form.engagement,
    stateOfResidence: form.stateOfResidence,
    memberId: form.memberId || null,
    idempotencyKey: key,
    ...pay,
  }
}

function check(form: Form, payView: boolean): Problems {
  const parsed = createEmployeeSchema.safeParse(inputOf(form, newId(), payView))
  const problems: Problems = {}
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? '')
      if (field && !problems[field]) problems[field] = issue.message
    }
  }
  if (!form.department) problems.department = 'Choose the department'
  return problems
}

export function EmployeeForm({ propertyId }: { propertyId: string | undefined }) {
  useScopedTitle('Add employee')
  const me = useMe()
  const online = useOnline()
  const options = useQuery({
    ...orpc.employees.options.queryOptions({ input: {} }),
    enabled: me.can('employee.manage'),
  })
  if (me.isPending) return <RowsSkeleton rows={6} label="Loading" />
  if (!me.can('employee.manage')) {
    return <NoAccess what="adding employees" ask="Only HR and the owner add employees." />
  }
  if (options.isPending) return <RowsSkeleton rows={6} label="Loading" />
  if (!options.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">{online ? problemMessage(options.error) : NEEDS_CONNECTION}</p>
        <LoadError onRetry={() => options.refetch()} retrying={options.isFetching} />
      </div>
    )
  }
  return (
    <Loaded
      options={options.data}
      propertyId={propertyId}
      payView={me.can('employee.pay_view')}
      online={online}
    />
  )
}

type LoadedProps = {
  options: EmployeeOptions
  propertyId: string | undefined
  payView: boolean
  online: boolean
}

function Loaded({ options, propertyId, payView, online }: LoadedProps) {
  const formId = useId()
  const navigate = useNavigate()
  const client = useQueryClient()
  const key = useRef(newId())
  const [form, setForm] = useState(() => startForm(options, propertyId))
  const [problems, setProblems] = useState<Problems>({})
  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }))
  const company = options.companies.find((c) => c.id === form.entityId)

  const save = useMutation({
    mutationFn: () => api.employees.create(inputOf(form, key.current, payView)),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.employees.key() })
      toast.success(`${saved.fullName} added`)
      void navigate({ to: '/employees/$employeeId', params: { employeeId: saved.id } })
    },
    onError: (error) => {
      const field = errorData(error).field
      const message = problemMessage(error)
      setProblems(typeof field === 'string' ? { [field]: message } : { form: message })
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const found = check(form, payView)
    setProblems(found)
    if (Object.keys(found).length > 0) return focusFirstProblem(event.currentTarget, ORDER, found)
    save.mutate()
  }

  const text = (name: keyof Form, label: string, extra: Record<string, unknown> = {}) => (
    <Field
      label={label}
      name={name}
      value={form[name] as string}
      error={problems[name]}
      onChange={(event) => set({ [name]: event.target.value } as Partial<Form>)}
      className="max-lg:h-11"
      {...extra}
    />
  )

  return (
    <div className="flex flex-col gap-5">
      <Link
        to="/employees"
        className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Employees
      </Link>
      <PageHeader
        title="Add employee"
        description="One record per person, whether or not they sign in to Vento."
      />
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-5">
        {problems.form ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problems.form}
          </p>
        ) : null}
        <Card className="flex flex-col gap-4 p-5">
          <h2 className="font-semibold">Who they are</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {text('fullName', 'Full name', {
              maxLength: 120,
              autoComplete: 'off',
              'data-autofocus': true,
            })}
            {text('staffNumber', 'Staff number', {
              maxLength: 20,
              hint: 'Vento suggests the next one.',
              className: 'num max-lg:h-11',
            })}
            {text('phone', 'Phone', { type: 'tel', autoComplete: 'off' })}
            {text('email', 'Email', { type: 'email', hint: 'Optional. For payslips.' })}
          </div>
        </Card>
        <Card className="flex flex-col gap-4 p-5">
          <h2 className="font-semibold">Where they work</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Company"
              name="entityId"
              value={form.entityId}
              error={problems.entityId}
              options={options.companies.map((c) => ({ value: c.id, label: c.name }))}
              onChange={(event) => set({ entityId: event.target.value, propertyIds: [] })}
            />
            <SelectField
              label="Department"
              name="department"
              value={form.department}
              error={problems.department}
              options={DEPARTMENTS}
              onChange={(event) => set({ department: event.target.value })}
            />
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium text-text-2">Hotels</legend>
            {(company?.hotels ?? []).map((hotel) => (
              // biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it.
              <label key={hotel.id} className="flex min-h-11 items-center gap-2.5">
                <Checkbox
                  name="propertyIds"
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
            {problems.propertyIds ? (
              <p role="alert" className="text-sm text-ro">
                {problems.propertyIds}
              </p>
            ) : null}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            {text('jobTitle', 'Job', { maxLength: 80, placeholder: 'e.g. Room attendant' })}
            {text('startDate', 'Start date', { type: 'date' })}
          </div>
        </Card>
        {payView ? (
          <Card className="flex flex-col gap-4 p-5">
            <h2 className="font-semibold">Pay</h2>
            <Segmented
              label="Engagement"
              value={form.engagement}
              options={ENGAGEMENT_OPTIONS}
              onChange={(engagement) => set({ engagement })}
            />
            {form.engagement === 'casual' ? (
              text('dailyRate', 'Daily rate', {
                inputMode: 'decimal',
                placeholder: 'e.g. 6,000.00',
                className: 'num max-lg:h-11',
              })
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {options.components.map((c) => (
                  <Field
                    key={c.id}
                    label={`${c.name} a month`}
                    inputMode="decimal"
                    value={form.amounts[c.id] ?? ''}
                    placeholder="Not paid"
                    error={problems[`component:${c.id}`]}
                    onChange={(event) =>
                      set({ amounts: { ...form.amounts, [c.id]: event.target.value } })
                    }
                    className="num max-lg:h-11"
                  />
                ))}
              </div>
            )}
          </Card>
        ) : (
          <p className="text-sm text-text-2">
            Pay, bank and tax details are added by someone who can see pay.
          </p>
        )}
        {payView ? (
          <Card className="flex flex-col gap-4 p-5">
            <h2 className="font-semibold">Bank, pension and tax</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {text('bankName', 'Bank', { maxLength: 60, placeholder: 'e.g. GTBank' })}
              {text('accountNumber', 'Account number', {
                inputMode: 'numeric',
                maxLength: 13,
                hint: '10 digits.',
                className: 'num max-lg:h-11',
              })}
              {text('accountName', 'Account name', { maxLength: 120 })}
              {text('pfa', 'PFA', { maxLength: 80, hint: 'Their pension fund administrator.' })}
              {text('pensionNumber', 'Pension number', {
                maxLength: 20,
                hint: 'The RSA PIN, like PEN100012345678.',
                className: 'num max-lg:h-11',
              })}
              {text('taxId', 'Tax ID', { maxLength: 20, className: 'num max-lg:h-11' })}
              <SelectField
                label="State of residence"
                name="stateOfResidence"
                value={form.stateOfResidence}
                error={problems.stateOfResidence}
                hint="For PAYE."
                options={STATES}
                onChange={(event) => set({ stateOfResidence: event.target.value })}
              />
              {text('nhfNumber', 'NHF number', { maxLength: 20, className: 'num max-lg:h-11' })}
            </div>
            <p className="text-sm text-text-2">
              Leave the bank empty if they haven't given it yet.
            </p>
          </Card>
        ) : null}
        <Card className="flex flex-col gap-4 p-5">
          <h2 className="font-semibold">Vento sign-in</h2>
          <SelectField
            label="Signs in as"
            name="memberId"
            value={form.memberId}
            error={problems.memberId}
            hint="Most staff don't sign in. Pick the member only if this person does."
            options={[
              { value: '', label: "Doesn't sign in" },
              ...options.members
                .filter((m) => !m.linked)
                .map((m) => ({ value: m.id, label: m.name })),
            ]}
            onChange={(event) => set({ memberId: event.target.value })}
          />
        </Card>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {!online ? <span className="text-sm text-text-3">{NEEDS_CONNECTION}</span> : null}
          <Button
            className="max-lg:h-11"
            onClick={() => void navigate({ to: '/employees' })}
            disabled={save.isPending}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="max-lg:h-11"
            disabled={!online}
            loading={save.isPending}
          >
            <UserPlus className="size-4" aria-hidden="true" />
            Save
          </Button>
        </div>
      </form>
    </div>
  )
}
