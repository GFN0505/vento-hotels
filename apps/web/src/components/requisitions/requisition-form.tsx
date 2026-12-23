// New requisition / Edit draft (spec: stage-5-requisitions.md, "User flow" 1): the store asked, the
// department it's for, a note and the lines (item and quantity in its issue unit), each with what
// the store holds and a warning when more is asked than it has (D35). Save draft, or Submit for
// approval: someone else approves it, the owner's own is approved at once and marked self-approved
// (D42, decision 0041). Leaving with unsaved changes asks first.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  newId,
  REQUISITION_DEPARTMENT_LABELS,
  REQUISITION_DEPARTMENTS,
  type RequisitionDepartment,
  type RequisitionDetail,
  type RequisitionFieldsInput,
  requisitionFieldsSchema,
} from '@vento/shared'
import { ChevronLeft, Send } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { LeaveConfirm } from '@/components/hotels/leave-confirm'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, recheckFields } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { quantityOf } from './format'
import { type ItemLine, ItemLines } from './item-lines'
import { useStockCheck } from './use-stock-check'

type Form = { storeId: string; department: string; note: string; lines: ItemLine[] }

const blank = (): ItemLine => ({ key: newId(), storeItemId: '', quantity: '' })

const formOf = (r: RequisitionDetail | undefined): Form => ({
  storeId: r?.storeId ?? '',
  department: r?.department ?? '',
  note: r?.note ?? '',
  lines: r
    ? r.lines.map((l) => ({
        key: newId(),
        storeItemId: l.storeItemId,
        quantity: String(Number(l.asked)),
      }))
    : [blank()],
})

function inputOf(form: Form, propertyId: string): RequisitionFieldsInput {
  return {
    propertyId,
    storeId: form.storeId,
    department: form.department as RequisitionDepartment,
    note: form.note.trim() || undefined,
    lines: form.lines.map((l) => ({
      storeItemId: l.storeItemId,
      quantity: quantityOf(l.quantity) ?? l.quantity,
    })),
  }
}

function check(form: Form, propertyId: string): Record<string, string> {
  const problems: Record<string, string> = {}
  if (!form.storeId) problems.storeId = 'Pick the store you are asking'
  if (!form.department) problems.department = 'Pick the department it is for'
  form.lines.forEach((l, i) => {
    if (!l.storeItemId) problems[`lines.${i}.storeItemId`] = 'Pick the item'
  })
  const parsed = requisitionFieldsSchema.safeParse(inputOf(form, propertyId))
  if (parsed.success) return problems
  for (const issue of parsed.error.issues) {
    const key = issue.path.join('.')
    if (key === 'storeId' || key === 'department' || key.endsWith('storeItemId')) continue
    problems[key] ??= issue.message
  }
  return problems
}

type Props = { propertyId: string; requisition?: RequisitionDetail }

export function RequisitionForm({ propertyId, requisition }: Props) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [initial] = useState(() => formOf(requisition))
  const [form, setForm] = useState(initial)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState<string>()
  const [done, setDone] = useState(false)
  const options = useQuery(orpc.requisitions.options.queryOptions({ input: { propertyId } }))
  const owner = useMe().role === 'owner'
  const stock = useStockCheck(form.storeId, form.lines)
  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }))
  const dirty = !done && JSON.stringify(form) !== JSON.stringify(initial)

  const save = useMutation({
    mutationFn: async (submit: boolean) => {
      const fields = inputOf(form, propertyId)
      const saved = requisition
        ? await api.requisitions.update({
            ...fields,
            requisitionId: requisition.id,
            version: requisition.version,
          })
        : await api.requisitions.create({ ...fields, idempotencyKey: newId() })
      if (!submit) return { saved, error: undefined }
      try {
        const sent = await api.requisitions.submit({
          requisitionId: saved.id,
          version: saved.version,
        })
        return { saved: sent, error: undefined }
      } catch (error) {
        // The draft is saved; its page shows it.
        return { saved, error: problemMessage(error) }
      }
    },
    onSuccess: ({ saved, error }) => {
      void client.invalidateQueries({ queryKey: orpc.requisitions.key() })
      if (error) toast.error(`Saved as a draft. ${error}`)
      else if (saved.status === 'submitted') toast.success(`${saved.number} sent for approval`)
      else if (saved.status === 'approved') toast.success(`${saved.number} approved`)
      else toast.success('Draft saved')
      setDone(true)
      void navigate({
        to: '/stores/requisitions/$requisitionId',
        params: { requisitionId: saved.id },
        ignoreBlocker: true,
      })
    },
    onError: (error) => setFailure(problemMessage(error)),
  })

  function go(submit: boolean) {
    const found = check(form, propertyId)
    recheckFields(document.getElementById(formId) as HTMLFormElement | null)
    setProblems(found)
    setFailure(undefined)
    if (Object.keys(found).length > 0) {
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>(`#${CSS.escape(formId)} [aria-invalid="true"]`)
          ?.focus(),
      )
      return
    }
    save.mutate(submit)
  }
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    go(true)
  }

  if (options.isPending) return <RowsSkeleton rows={6} label="Loading the requisition form" />
  if (!options.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">{problemMessage(options.error)}</p>
        <LoadError onRetry={() => options.refetch()} retrying={options.isFetching} />
      </div>
    )
  }
  const data = options.data
  const store = data.stores.find((s) => s.id === form.storeId)
  return (
    <div className="flex flex-col gap-5">
      <Link
        to={requisition ? '/stores/requisitions/$requisitionId' : '/stores/requisitions'}
        params={requisition ? { requisitionId: requisition.id } : {}}
        className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        {requisition ? (requisition.number ?? 'Draft requisition') : 'Requisitions'}
      </Link>
      <PageHeader
        title={
          requisition ? `Edit ${requisition.number ?? 'draft requisition'}` : 'New requisition'
        }
        description={data.hotelName}
      />
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {failure ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {failure}
          </p>
        ) : null}
        <Card className="flex flex-col gap-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Store"
              name="storeId"
              value={form.storeId}
              placeholder="Which store you're asking"
              error={problems.storeId}
              options={data.stores.map((s) => ({ value: s.id, label: s.name }))}
              onChange={(event) =>
                // Items belong to the store: pick them again.
                set({ storeId: event.target.value, lines: [blank()] })
              }
            />
            <SelectField
              label="For"
              name="department"
              value={form.department}
              placeholder="The department it's for"
              error={problems.department}
              options={REQUISITION_DEPARTMENTS.map((d) => ({
                value: d,
                label: REQUISITION_DEPARTMENT_LABELS[d],
              }))}
              onChange={(event) => set({ department: event.target.value })}
            />
          </div>
          <Field
            label="Note (optional)"
            name="note"
            value={form.note}
            maxLength={200}
            autoComplete="off"
            placeholder="e.g. Pepper soup for the Saturday wedding lunch"
            error={problems.note}
            onChange={(event) => set({ note: event.target.value })}
            className="max-lg:h-11"
          />
        </Card>
        <Card className="flex flex-col gap-4 p-5">
          <ItemLines
            lines={form.lines}
            items={store?.items ?? []}
            problems={problems}
            onLine={(key, change) =>
              set({ lines: form.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) })
            }
            onAdd={() => set({ lines: [...form.lines, blank()] })}
            onRemove={(key) => set({ lines: form.lines.filter((l) => l.key !== key) })}
            stock={stock}
            storeName={store?.name ?? 'store'}
          />
          <p className="text-sm text-text-2">
            {owner
              ? "As the owner, it's approved when you submit and marked self-approved on your daily report."
              : 'You raise it, so someone else approves it: the GM, or the F&B manager for the kitchen and bar.'}
          </p>
        </Card>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {!online ? <span className="text-sm text-text-3">Changes need a connection.</span> : null}
          <Button
            size="lg"
            className="max-lg:h-11"
            disabled={!online || save.isPending}
            loading={save.isPending && save.variables === false}
            onClick={() => go(false)}
          >
            Save draft
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="max-lg:h-11"
            disabled={!online || save.isPending}
            loading={save.isPending && save.variables === true}
          >
            <Send className="size-4" aria-hidden="true" />
            Submit
          </Button>
        </div>
      </form>
      <LeaveConfirm
        dirty={dirty}
        name={requisition?.number ?? 'this requisition'}
        onDiscard={() => setDone(true)}
      />
    </div>
  )
}
