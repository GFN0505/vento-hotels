// New bill / Edit draft (spec: stage-5-suppliers-bills, "User flow" 2–3): supplier, hotel (its
// company follows), the supplier's invoice number, bill date and due date (bill date + 30 days unless
// changed), lines (account, department, description, amount) and input VAT. Save draft, then
// Submit for approval to someone whose limit covers it ("You raised this bill, so someone else
// approves it."), or, for the owner within their limit, Approve (self-approved; D42, decision 0041).
// A supplier invoice number already on one of its bills warns as soon as it's typed (D43).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  type BillDetail,
  type BillFieldsInput,
  billFieldsSchema,
  billTotals,
  defaultDueDate,
  LEDGER_DEPARTMENT_LABELS,
  LEDGER_DEPARTMENTS,
  newId,
} from '@vento/shared'
import { Plus, Trash2 } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { useGuardedClose } from '@/components/corporate/use-guarded-close'
import { useProperty } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Field, recheckFields } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { amountOf, approvalLine, naira, withinLimit } from './format'
import { takenWords, useBillNumberTaken } from './use-bill-number'

type Line = {
  key: string
  accountId: string
  department: string
  description: string
  amount: string
}
type Form = {
  supplierId: string
  propertyId: string
  supplierInvoiceNumber: string
  billDate: string
  dueDate: string
  inputVat: string
  lines: Line[]
}
type Action = 'draft' | 'approve' | 'submit'

const blankLine = (): Line => ({
  key: newId(),
  accountId: '',
  department: '',
  description: '',
  amount: '',
})

const formOf = (bill: BillDetail | undefined, propertyId: string): Form => ({
  supplierId: bill?.supplierId ?? '',
  propertyId: bill?.propertyId ?? propertyId,
  supplierInvoiceNumber: bill?.supplierInvoiceNumber ?? '',
  billDate: bill?.billDate ?? '',
  dueDate: bill?.dueDate ?? '',
  inputVat: bill && bill.inputVat !== '0.00' ? bill.inputVat : '',
  lines: bill
    ? bill.lines.map((l) => ({
        key: newId(),
        accountId: l.accountId,
        department: l.department ?? '',
        description: l.description,
        amount: l.amount,
      }))
    : [blankLine()],
})

function inputOf(form: Form): BillFieldsInput {
  return {
    supplierId: form.supplierId,
    propertyId: form.propertyId,
    supplierInvoiceNumber: form.supplierInvoiceNumber,
    billDate: form.billDate,
    dueDate: form.dueDate || undefined,
    inputVat: form.inputVat.trim() || undefined,
    lines: form.lines.map((l) => ({
      accountId: l.accountId,
      department: (l.department || null) as BillFieldsInput['lines'][number]['department'],
      description: l.description,
      amount: l.amount,
    })),
  }
}

// "lines.0.amount" → the problem under that field.
function check(form: Form): Record<string, string> {
  const parsed = billFieldsSchema.safeParse(inputOf(form))
  const problems: Record<string, string> = {}
  if (!form.supplierId) problems.supplierId = 'Pick the supplier'
  if (!form.billDate) problems.billDate = 'Enter the bill date'
  if (parsed.success) return problems
  for (const issue of parsed.error.issues) {
    const key = issue.path.join('.')
    if (key === 'supplierId' || key === 'propertyId') continue
    if (key.endsWith('accountId')) problems[key] ??= 'Pick the account'
    else problems[key] ??= issue.message
  }
  return problems
}

export function BillSheet({ bill, onClose }: { bill?: BillDetail; onClose: () => void }) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const navigate = useNavigate()
  const { current, properties } = useProperty()
  const [initial] = useState(() => formOf(bill, current?.id ?? properties[0]?.id ?? ''))
  const [form, setForm] = useState(initial)
  const [dueTouched, setDueTouched] = useState(Boolean(bill))
  const [approver, setApprover] = useState('')
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState<string>()
  const dirty = JSON.stringify(form) !== JSON.stringify(initial)
  const guard = useGuardedClose(
    dirty,
    onClose,
    bill ? 'Discard changes to this draft?' : 'Discard this bill?',
  )

  const options = useQuery({
    ...orpc.bills.options.queryOptions({ input: { propertyId: form.propertyId } }),
    enabled: Boolean(form.propertyId),
  })
  const suppliers = useQuery(
    orpc.suppliers.list.queryOptions({ input: { segment: 'active', page: 1, pageSize: 100 } }),
  )
  const totals = billTotals(
    form.lines.map((l) => ({ amount: amountOf(l.amount) ?? '0' })),
    amountOf(form.inputVat) ?? '0',
  )
  // null is no limit at all (the owner's default), not "can't approve" (D42).
  const limit = options.data ? options.data.myLimit : '0.00'
  const owner = useMe().role === 'owner'
  // Nobody approves a bill they entered; the owner self-approves (D42). Someone else's draft is
  // approved here if its page says the reader may.
  const canApprove =
    withinLimit(limit, totals.total) && (owner || Boolean(bill?.can.approve && !bill.enteredByMe))
  const taken = useBillNumberTaken(form.supplierId, form.supplierInvoiceNumber, bill?.id)
  const supplierName =
    suppliers.data?.items.find((s) => s.id === form.supplierId)?.name ?? 'This supplier'
  const approvers = useQuery({
    ...orpc.bills.approvers.queryOptions({
      input: { propertyId: form.propertyId, total: totals.total },
    }),
    enabled: !canApprove && Boolean(form.propertyId) && totals.total !== '0.00',
  })

  // The bill date starts on the hotel's business date; the due date follows it until changed.
  const billDate = form.billDate || options.data?.businessDate || ''
  const dueDate = form.dueDate || (billDate ? defaultDueDate(billDate) : '')
  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }))
  const setLine = (key: string, change: Partial<Line>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) }))

  const save = useMutation({
    mutationFn: async (action: Action) => {
      const fields = inputOf({ ...form, billDate, dueDate })
      const saved = bill
        ? await api.bills.update({ ...fields, billId: bill.id, version: bill.version })
        : await api.bills.create({ ...fields, idempotencyKey: newId() })
      try {
        if (action === 'approve')
          return {
            bill: await api.bills.approve({ billId: saved.id, version: saved.version }),
            action,
          }
        if (action === 'submit') {
          return {
            bill: await api.bills.submit({
              billId: saved.id,
              approverMemberId: approver,
              idempotencyKey: newId(),
            }),
            action,
          }
        }
      } catch (error) {
        // The draft is saved; the bill's page shows it with what went wrong.
        return { bill: saved, action: 'draft' as const, error: problemMessage(error) }
      }
      return { bill: saved, action }
    },
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: orpc.bills.key() })
      void client.invalidateQueries({ queryKey: orpc.suppliers.key() })
      if ('error' in result && result.error) toast.error(`Saved as a draft. ${result.error}`)
      else if (result.action === 'approve') toast.success('Bill approved and posted')
      else if (result.action === 'submit')
        toast.success(`Sent to ${result.bill.approval?.approverName ?? 'the approver'}`)
      else toast.success('Draft saved')
      onClose()
      void navigate({ to: '/finance/bills/$billId', params: { billId: result.bill.id } })
    },
    onError: (error) => setFailure(problemMessage(error)),
  })

  function submit(action: Action) {
    const found = check({ ...form, billDate, dueDate })
    recheckFields(document.getElementById(formId) as HTMLFormElement | null)
    if (action === 'submit' && !approver) found.approver = 'Pick who approves it'
    setProblems(found)
    setFailure(undefined)
    if (Object.keys(found).length > 0) {
      const first = document.querySelector<HTMLElement>(
        `#${CSS.escape(formId)} [aria-invalid="true"]`,
      )
      first?.focus()
      return
    }
    save.mutate(action)
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    submit(canApprove ? 'approve' : 'submit')
  }

  const accountOptions = (options.data?.accounts ?? []).map((a) => ({
    value: a.id,
    label: a.label,
    group: a.type === 'expense' ? 'Expenses' : 'Assets',
  }))
  const supplierOptions = (suppliers.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))
  const withoutPin = approvers.data?.withoutPin ?? []

  const footer = guard.bar ?? (
    <>
      <span className="grow" />
      {!online ? <span className="text-sm text-text-3">Changes need a connection.</span> : null}
      <Button onClick={guard.close} disabled={save.isPending}>
        Cancel
      </Button>
      <Button
        disabled={!online || save.isPending}
        loading={save.isPending && save.variables === 'draft'}
        onClick={() => submit('draft')}
      >
        Save draft
      </Button>
      <Button
        type="submit"
        form={formId}
        variant="primary"
        disabled={!online || save.isPending}
        loading={save.isPending && save.variables !== 'draft'}
      >
        {canApprove ? 'Approve' : 'Submit for approval'}
      </Button>
    </>
  )

  return (
    <Sheet
      open
      size="lg"
      onClose={() => (save.isPending ? undefined : guard.close())}
      title={bill ? `Edit ${bill.supplierInvoiceNumber}` : 'New bill'}
      description="A supplier's invoice. It posts to the company's books when approved."
      footer={footer}
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {failure ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {failure}
          </p>
        ) : null}
        <Combobox
          label="Supplier"
          name="supplierId"
          value={form.supplierId}
          options={supplierOptions}
          placeholder={suppliers.isPending ? 'Loading…' : 'Type to find the supplier'}
          error={problems.supplierId}
          onChange={(supplierId) => set({ supplierId })}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Hotel"
            name="propertyId"
            value={form.propertyId}
            disabled={Boolean(bill)}
            hint={options.data ? `Books of ${options.data.companyName}` : undefined}
            options={properties.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(event) =>
              set({
                propertyId: event.target.value,
                // Accounts belong to the hotel's company: pick them again.
                lines: form.lines.map((l) => ({ ...l, accountId: '' })),
              })
            }
          />
          <Field
            label="Supplier's invoice number"
            name="supplierInvoiceNumber"
            value={form.supplierInvoiceNumber}
            maxLength={40}
            autoComplete="off"
            placeholder="e.g. INV-2041"
            error={problems.supplierInvoiceNumber}
            hint={
              taken ? (
                <span className="font-medium text-am" role="status">
                  {takenWords(supplierName, taken.supplierInvoiceNumber)}
                </span>
              ) : undefined
            }
            onChange={(event) => set({ supplierInvoiceNumber: event.target.value })}
            className="num max-lg:h-11"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Bill date"
            name="billDate"
            type="date"
            value={billDate}
            error={problems.billDate}
            onChange={(event) =>
              set({
                billDate: event.target.value,
                ...(dueTouched ? {} : { dueDate: '' }),
              })
            }
            className="num max-lg:h-11"
          />
          <Field
            label="Due date"
            name="dueDate"
            type="date"
            value={dueDate}
            min={billDate || undefined}
            hint={dueTouched ? undefined : '30 days after the bill date'}
            error={problems.dueDate}
            onChange={(event) => {
              setDueTouched(true)
              set({ dueDate: event.target.value })
            }}
            className="num max-lg:h-11"
          />
        </div>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 font-semibold">Lines</legend>
          {problems.lines ? <p className="text-sm text-ro">{problems.lines}</p> : null}
          {form.lines.map((line, index) => (
            <fieldset
              key={line.key}
              className="flex flex-col gap-3 rounded-md border border-border p-3"
              aria-label={`Line ${index + 1}`}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Combobox
                  label="Account"
                  value={line.accountId}
                  options={accountOptions}
                  placeholder={options.isPending ? 'Loading…' : 'e.g. Food cost'}
                  error={problems[`lines.${index}.accountId`]}
                  onChange={(accountId) => {
                    const suggested = options.data?.accounts.find((a) => a.id === accountId)
                    setLine(line.key, {
                      accountId,
                      department: line.department || suggested?.department || '',
                    })
                  }}
                />
                <SelectField
                  label="Department"
                  value={line.department}
                  placeholder="None"
                  options={LEDGER_DEPARTMENTS.map((d) => ({
                    value: d,
                    label: LEDGER_DEPARTMENT_LABELS[d],
                  }))}
                  onChange={(event) => setLine(line.key, { department: event.target.value })}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Description"
                  value={line.description}
                  maxLength={120}
                  autoComplete="off"
                  placeholder="e.g. Croaker and prawns"
                  error={problems[`lines.${index}.description`]}
                  onChange={(event) => setLine(line.key, { description: event.target.value })}
                  className="max-lg:h-11"
                />
                <Field
                  label="Amount"
                  value={line.amount}
                  inputMode="decimal"
                  prefix="₦"
                  autoComplete="off"
                  error={problems[`lines.${index}.amount`]}
                  onChange={(event) => setLine(line.key, { amount: event.target.value })}
                  className="num max-lg:h-11"
                />
              </div>
              {form.lines.length > 1 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="self-start max-lg:h-11"
                  onClick={() => set({ lines: form.lines.filter((l) => l.key !== line.key) })}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                  Remove line {index + 1}
                </Button>
              ) : null}
            </fieldset>
          ))}
          {form.lines.length < 20 ? (
            <Button
              className="self-start max-lg:h-11"
              onClick={() => set({ lines: [...form.lines, blankLine()] })}
            >
              <Plus className="size-4" aria-hidden="true" />
              Add line
            </Button>
          ) : null}
        </fieldset>
        <Field
          label="Input VAT"
          name="inputVat"
          value={form.inputVat}
          inputMode="decimal"
          prefix="₦"
          autoComplete="off"
          hint="Only if the supplier charged VAT on the invoice"
          error={problems.inputVat}
          onChange={(event) => set({ inputVat: event.target.value })}
          className="num max-lg:h-11 sm:max-w-xs"
        />
        <dl className="num flex flex-col gap-1 rounded-md bg-surface-2 px-4 py-3">
          <div className="flex justify-between gap-3 text-text-2">
            <dt>Lines</dt>
            <dd>{naira(totals.subtotal)}</dd>
          </div>
          <div className="flex justify-between gap-3 text-text-2">
            <dt>Input VAT</dt>
            <dd>{naira(totals.inputVat)}</dd>
          </div>
          <div className="flex justify-between gap-3 text-md font-semibold">
            <dt>Total</dt>
            <dd>{naira(totals.total)}</dd>
          </div>
        </dl>
        {canApprove && owner ? (
          <p className="rounded-sm bg-surface-2 px-3 py-2 text-sm text-text-2">
            {approvalLine({ limit, total: totals.total, owner, own: true })}
          </p>
        ) : null}
        {!canApprove && options.data ? (
          <div className="flex flex-col gap-3">
            <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
              {approvalLine({ limit, total: totals.total, owner, own: !bill || bill.enteredByMe })}
            </p>
            <SelectField
              label="Approver"
              value={approver}
              placeholder={approvers.isPending ? 'Loading…' : 'Pick who approves it'}
              error={problems.approver}
              hint={
                withoutPin.length
                  ? `${withoutPin.join(', ')} can't approve yet: no approval PIN set.`
                  : 'They approve in their approvals inbox with their PIN.'
              }
              options={(approvers.data?.approvers ?? []).map((a) => ({
                value: a.memberId,
                label: `${a.name} · ${a.role}`,
              }))}
              onChange={(event) => setApprover(event.target.value)}
            />
          </div>
        ) : null}
      </form>
    </Sheet>
  )
}
