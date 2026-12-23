// New travel agent / Edit Skyline Travel & Tours (spec: stage-4-travel-agents, "Travel agent
// record"; pattern: the corporate account sheet): name, contact person, phone, email, IATA number,
// Commission % (for your records) and notes, and Bills to corporate account (Stage 5 brick 3: the
// agent's bookings bill to that account). A name already used offers "Open Skyline Travel & Tours".
// Archive asks first. Closing with changes asks too.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  type AgentDetail,
  agentFieldsSchema,
  type CreateAgentInput,
  normalizePhone,
  type UpdateAgentInput,
} from '@vento/shared'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { AccountPicker, type Picked } from '@/components/corporate/account-picker'
import { useGuardedClose } from '@/components/corporate/use-guarded-close'
import { useProperty } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { EmailField } from '@/components/ui/email-field'
import { Field } from '@/components/ui/field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { errorCode, errorData, problemMessage } from '@/lib/errors'
import { focusFirstProblem } from '@/lib/forms'
import { useOnline } from '@/offline/connection'

type Form = {
  name: string
  contactName: string
  phone: string
  email: string
  iataNumber: string
  commissionPercent: string
  notes: string
}
type Problems = Partial<Record<keyof Form | 'form', string>>
const FIELDS: readonly (keyof Form)[] = [
  'name',
  'contactName',
  'phone',
  'email',
  'iataNumber',
  'commissionPercent',
  'notes',
]
const OPTIONAL = FIELDS.filter((f) => f !== 'name') as Exclude<keyof Form, 'name'>[]

const formOf = (agent?: AgentDetail): Form => ({
  name: agent?.name ?? '',
  contactName: agent?.contactName ?? '',
  // Never the number on file (D45): blank keeps it.
  phone: '',
  email: agent?.email ?? '',
  iataNumber: agent?.iataNumber ?? '',
  commissionPercent: agent?.commissionPercent ? String(Number(agent.commissionPercent)) : '',
  notes: agent?.notes ?? '',
})

function check(form: Form): Problems {
  const parsed = agentFieldsSchema.safeParse(form)
  if (parsed.success) return {}
  const problems: Problems = {}
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as keyof Form | undefined
    if (field && !problems[field]) problems[field] = issue.message
  }
  return problems
}

const fieldProblem = (field: keyof Form) => (value: string) =>
  check({ ...formOf(), name: 'Valid name', [field]: value })[field]

// How the server stores a value, to send only what changed.
function stored(field: keyof Form, value: string): string | null {
  const typed = value.trim()
  if (!typed) return null
  if (field === 'phone') return normalizePhone(typed) ?? typed
  if (field === 'email') return typed.toLowerCase()
  if (field === 'iataNumber') return typed.replace(/[\s-]/g, '')
  if (field === 'commissionPercent') return Number(typed.replace('%', '')).toFixed(2)
  return typed
}

function createInput(form: Form, billsTo: Picked | undefined): CreateAgentInput {
  const input: CreateAgentInput = { name: form.name.trim() }
  if (billsTo) input.billsToAccountId = billsTo.id
  for (const field of OPTIONAL) if (form[field].trim()) input[field] = form[field].trim()
  return input
}

function updateInput(
  agent: AgentDetail,
  form: Form,
  billsTo: Picked | undefined,
): UpdateAgentInput {
  const input: UpdateAgentInput = { agentId: agent.id, version: agent.version }
  if ((billsTo?.id ?? null) !== (agent.billsTo?.id ?? null))
    input.billsToAccountId = billsTo?.id ?? null
  if (form.name.trim() !== agent.name) input.name = form.name.trim()
  for (const field of OPTIONAL) {
    if (field === 'phone') {
      // The phone isn't pre-filled (it's masked), so only a typed one changes it.
      if (form.phone.trim()) input.phone = form.phone.trim()
      continue
    }
    if (stored(field, form[field]) !== (agent[field] ?? null))
      input[field] = form[field].trim() || null
  }
  return input
}

type Taken = { agentId: string; message: string; name: string }

export function AgentSheet({ agent, onClose }: { agent?: AgentDetail; onClose: () => void }) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [form, setForm] = useState(() => formOf(agent))
  const { current } = useProperty()
  const [billsTo, setBillsTo] = useState<Picked | undefined>(agent?.billsTo ?? undefined)
  const [problems, setProblems] = useState<Problems>({})
  const [taken, setTaken] = useState<Taken>()
  const dirty =
    JSON.stringify(form) !== JSON.stringify(formOf(agent)) ||
    (billsTo?.id ?? null) !== (agent?.billsTo?.id ?? null)
  const guard = useGuardedClose(
    dirty,
    onClose,
    agent ? `Discard changes to ${agent.name}?` : 'Discard this travel agent?',
  )
  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }))

  const save = useMutation({
    mutationFn: () =>
      agent
        ? api.travelAgents.update(updateInput(agent, form, billsTo))
        : api.travelAgents.create(createInput(form, billsTo)),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.travelAgents.key() })
      toast.success(agent ? 'Changes saved' : `${saved.name} added`)
      onClose()
      if (!agent) void navigate({ to: '/guests/agents/$agentId', params: { agentId: saved.id } })
    },
    onError: (error) => {
      if (errorCode(error) === 'AGENT_NAME_TAKEN') {
        setTaken({
          agentId: String(errorData(error).agentId ?? ''),
          message: problemMessage(error),
          name: form.name.trim(),
        })
        setProblems({})
        return
      }
      setProblems({ form: problemMessage(error) })
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const found = check(form)
    setProblems(found)
    setTaken(undefined)
    if (Object.keys(found).length > 0) return focusFirstProblem(event.currentTarget, FIELDS, found)
    save.mutate()
  }

  const footer = guard.bar ?? (
    <>
      <span className="grow" />
      {!online ? <span className="text-sm text-text-3">Changes need a connection.</span> : null}
      <Button onClick={guard.close} disabled={save.isPending}>
        Cancel
      </Button>
      <Button
        type="submit"
        form={formId}
        variant="primary"
        disabled={!online || (Boolean(agent) && !dirty)}
        loading={save.isPending}
      >
        {agent ? 'Save changes' : 'Add travel agent'}
      </Button>
    </>
  )

  return (
    <Sheet
      open
      onClose={() => (save.isPending ? undefined : guard.close())}
      title={agent ? `Edit ${agent.name}` : 'New travel agent'}
      description="One record per agency, shared by every hotel in the group."
      footer={footer}
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-5">
        {problems.form ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problems.form}
          </p>
        ) : null}
        {taken?.agentId ? (
          <p
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-sm bg-am-bg px-3 py-2 text-am"
          >
            <span className="grow">{taken.message}</span>
            <Button
              size="sm"
              className="max-lg:h-11"
              onClick={() => {
                onClose()
                void navigate({ to: '/guests/agents/$agentId', params: { agentId: taken.agentId } })
              }}
            >
              Open {taken.name}
            </Button>
          </p>
        ) : null}
        <Field
          label="Name"
          name="name"
          value={form.name}
          maxLength={120}
          placeholder="e.g. Skyline Travel & Tours"
          error={problems.name}
          validate={(value) => check({ ...form, name: value }).name}
          onChange={(event) => set({ name: event.target.value })}
          className="max-lg:h-11"
          data-autofocus
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Contact person"
            name="contactName"
            value={form.contactName}
            maxLength={80}
            autoComplete="off"
            error={problems.contactName}
            onChange={(event) => set({ contactName: event.target.value })}
            className="max-lg:h-11"
          />
          <Field
            label="Phone"
            name="phone"
            type="tel"
            inputMode="tel"
            value={form.phone}
            maxLength={30}
            autoComplete="off"
            placeholder="+234 809 555 0143"
            hint={agent?.maskedPhone ? `Leave blank to keep ${agent.maskedPhone}` : undefined}
            error={problems.phone}
            validate={fieldProblem('phone')}
            onChange={(event) => set({ phone: event.target.value })}
            className="num max-lg:h-11"
          />
        </div>
        <EmailField
          label="Email"
          name="email"
          autoComplete="email"
          optional
          value={form.email}
          onValueChange={(email) => set({ email })}
          error={problems.email}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="IATA number"
            name="iataNumber"
            value={form.iataNumber}
            maxLength={10}
            inputMode="numeric"
            autoComplete="off"
            hint="Optional, 7 or 8 digits"
            error={problems.iataNumber}
            validate={fieldProblem('iataNumber')}
            onChange={(event) => set({ iataNumber: event.target.value })}
            className="num max-lg:h-11"
          />
          <Field
            label="Commission % (for your records)"
            name="commissionPercent"
            value={form.commissionPercent}
            maxLength={6}
            inputMode="decimal"
            suffix="%"
            hint="0 to 30. Kept on each booking; nothing is paid from it."
            error={problems.commissionPercent}
            validate={fieldProblem('commissionPercent')}
            onChange={(event) => set({ commissionPercent: event.target.value })}
            className="num max-lg:h-11"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${formId}-notes`} className="text-sm font-medium text-text-2">
            Notes
          </label>
          <textarea
            id={`${formId}-notes`}
            name="notes"
            value={form.notes}
            maxLength={500}
            rows={3}
            aria-invalid={problems.notes ? true : undefined}
            aria-describedby={`${formId}-notes-hint`}
            onChange={(event) => set({ notes: event.target.value })}
            className="rounded-sm border border-input bg-surface px-3 py-2 focus-visible:outline-2 focus-visible:outline-ring"
          />
          <p
            id={`${formId}-notes-hint`}
            className={problems.notes ? 'text-sm text-ro' : 'text-sm text-text-3'}
          >
            {problems.notes ?? 'e.g. how they send rooming lists'}
          </p>
        </div>
        <AccountPicker
          label="Bills to corporate account"
          hint="Optional. Its bookings bill to this account, within its credit limit. Empty: the guest pays."
          propertyId={current?.id ?? ''}
          value={billsTo}
          onChange={setBillsTo}
          disabled={!online}
        />
      </form>
      {agent && !agent.archived ? <ArchiveAgent agent={agent} onDone={onClose} /> : null}
    </Sheet>
  )
}

function ArchiveAgent({ agent, onDone }: { agent: AgentDetail; onDone: () => void }) {
  const noteId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const [asking, setAsking] = useState(false)
  const run = useMutation({
    mutationFn: () => api.travelAgents.archive({ agentId: agent.id }),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.travelAgents.key() })
      toast.success(`${saved.name} archived`)
      setAsking(false)
      onDone()
    },
  })
  return (
    <section
      aria-labelledby={`${noteId}-title`}
      className="mt-6 flex flex-col items-start gap-2 rounded-lg border border-border p-4"
    >
      <h3 id={`${noteId}-title`} className="font-semibold text-ro">
        Archive travel agent
      </h3>
      <p id={noteId} className="text-sm text-text-2">
        It can't be picked on new bookings. Its bookings keep it, and its page stays readable.
      </p>
      <Button
        variant="danger"
        className="max-lg:h-11"
        disabled={!online}
        aria-describedby={noteId}
        onClick={() => setAsking(true)}
      >
        Archive travel agent
      </Button>
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={`Archive ${agent.name}?`}
        description="It can't be picked on new bookings. Bookings already made keep it."
        footer={
          <>
            <Button onClick={() => setAsking(false)} disabled={run.isPending}>
              Cancel
            </Button>
            <Button variant="danger" loading={run.isPending} onClick={() => run.mutate()}>
              Archive travel agent
            </Button>
          </>
        }
      >
        {run.error ? (
          <p role="alert" className="text-ro">
            {problemMessage(run.error)}
          </p>
        ) : null}
      </Dialog>
    </section>
  )
}
