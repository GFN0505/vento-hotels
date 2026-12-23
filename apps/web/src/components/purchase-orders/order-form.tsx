// New order / Edit draft (spec: stage-5-purchase-orders.md, "User flow" 1): supplier, store
// (delivered into), expected date, note and lines, with the total. Save draft, or Submit: someone
// else whose limit covers it approves it; the owner's own, within their limit, is approved at once
// and marked self-approved (D42, decision 0041). Leaving with unsaved changes asks first.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  dec,
  newId,
  type OrderFieldsInput,
  orderFieldsSchema,
  type PurchaseOrderDetail,
  toAmount,
} from '@vento/shared'
import { ChevronLeft, Send } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { LeaveConfirm } from '@/components/hotels/leave-confirm'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Combobox } from '@/components/ui/combobox'
import { Field, recheckFields } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { naira, priceOf, quantityOf } from './format'
import { type FormLine, lineValueOf, OrderLines } from './order-lines'

type Form = {
  supplierId: string
  storeId: string
  expectedDate: string
  note: string
  lines: FormLine[]
}
type Preset = { storeId?: string | undefined; itemId?: string | undefined }

const blank = (storeItemId = ''): FormLine => ({
  key: newId(),
  storeItemId,
  quantity: '',
  price: '',
})

const formOf = (order: PurchaseOrderDetail | undefined, preset: Preset): Form => ({
  supplierId: order?.supplierId ?? '',
  storeId: order?.storeId ?? preset.storeId ?? '',
  expectedDate: order?.expectedDate ?? '',
  note: order?.note ?? '',
  lines: order
    ? order.lines.map((l) => ({
        key: newId(),
        storeItemId: l.storeItemId,
        quantity: String(Number(l.quantity)),
        price: l.price,
      }))
    : [blank(preset.itemId)],
})

function inputOf(form: Form, propertyId: string): OrderFieldsInput {
  return {
    propertyId,
    storeId: form.storeId,
    supplierId: form.supplierId,
    expectedDate: form.expectedDate || undefined,
    note: form.note.trim() || undefined,
    lines: form.lines.map((l) => ({
      storeItemId: l.storeItemId,
      quantity: quantityOf(l.quantity) ?? l.quantity,
      price: priceOf(l.price) ?? l.price,
    })),
  }
}

function check(form: Form, propertyId: string): Record<string, string> {
  const problems: Record<string, string> = {}
  if (!form.supplierId) problems.supplierId = 'Pick the supplier'
  if (!form.storeId) problems.storeId = 'Pick the store it goes into'
  form.lines.forEach((l, i) => {
    if (!l.storeItemId) problems[`lines.${i}.storeItemId`] = 'Pick the item'
  })
  const parsed = orderFieldsSchema.safeParse(inputOf(form, propertyId))
  if (parsed.success) return problems
  for (const issue of parsed.error.issues) {
    const key = issue.path.join('.')
    if (key === 'supplierId' || key === 'storeId' || key.endsWith('storeItemId')) continue
    problems[key] ??= issue.message
  }
  return problems
}

type Props = { propertyId: string; order?: PurchaseOrderDetail; preset?: Preset }

export function OrderForm({ propertyId, order, preset = {} }: Props) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [initial] = useState(() => formOf(order, preset))
  const [form, setForm] = useState(initial)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState<string>()
  const [done, setDone] = useState(false)
  const options = useQuery(orpc.purchaseOrders.options.queryOptions({ input: { propertyId } }))
  const owner = useMe().role === 'owner'
  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }))
  const dirty = !done && JSON.stringify(form) !== JSON.stringify(initial)

  const save = useMutation({
    mutationFn: async (submit: boolean) => {
      const fields = inputOf(form, propertyId)
      const saved = order
        ? await api.purchaseOrders.update({ ...fields, orderId: order.id, version: order.version })
        : await api.purchaseOrders.create({ ...fields, idempotencyKey: newId() })
      if (!submit) return { order: saved, error: undefined }
      try {
        const sent = await api.purchaseOrders.submit({
          orderId: saved.id,
          version: saved.version,
          idempotencyKey: newId(),
        })
        return { order: sent, error: undefined }
      } catch (error) {
        // The draft is saved; its page shows it.
        return { order: saved, error: problemMessage(error) }
      }
    },
    onSuccess: ({ order: saved, error }) => {
      void client.invalidateQueries({ queryKey: orpc.purchaseOrders.key() })
      if (error) toast.error(`Saved as a draft. ${error}`)
      else if (saved.status === 'approved') toast.success(`${saved.number} approved`)
      else if (saved.status === 'pending_approval')
        toast.success(`${saved.number} sent to ${saved.approval?.approverName ?? 'the approver'}`)
      else toast.success('Draft saved')
      setDone(true)
      void navigate({
        to: '/stores/orders/$orderId',
        params: { orderId: saved.id },
        ignoreBlocker: true,
      })
    },
    onError: (error) => setFailure(problemMessage(error)),
  })

  function go(submit: boolean) {
    const found = check(form, propertyId)
    // The same words as last time show again too (D36).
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

  if (options.isPending) return <RowsSkeleton rows={6} label="Loading the order form" />
  if (!options.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">Couldn't load the order form.</p>
        <LoadError onRetry={() => options.refetch()} retrying={options.isFetching} />
      </div>
    )
  }
  const data = options.data
  const store = data.stores.find((s) => s.id === form.storeId)
  const total = toAmount(form.lines.reduce((sum, l) => sum.plus(lineValueOf(l)), dec('0')))
  // Only the owner approves their own order, within their limit (D42).
  const within =
    owner &&
    (data.myLimit === null ||
      (data.myLimit !== '0.00' && dec(data.myLimit).greaterThanOrEqualTo(total)))
  return (
    <div className="flex flex-col gap-5">
      <Link
        to={order ? '/stores/orders/$orderId' : '/stores/orders'}
        params={order ? { orderId: order.id } : {}}
        className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        {order ? (order.number ?? 'Draft order') : 'Purchase orders'}
      </Link>
      <PageHeader title={order ? `Edit ${order.number ?? 'draft order'}` : 'New order'} />
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {failure ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {failure}
          </p>
        ) : null}
        <Card className="flex flex-col gap-4 p-5">
          <Combobox
            label="Supplier"
            name="supplierId"
            value={form.supplierId}
            options={data.suppliers.map((s) => ({ value: s.id, label: s.name }))}
            placeholder="Type to find the supplier"
            error={problems.supplierId}
            hint={
              data.suppliers.find((s) => s.id === form.supplierId && !s.hasEmail)
                ? 'No email for this supplier: print the order and mark it sent.'
                : undefined
            }
            onChange={(supplierId) => set({ supplierId })}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Store"
              name="storeId"
              value={form.storeId}
              placeholder="Where it's delivered"
              error={problems.storeId}
              options={data.stores.map((s) => ({ value: s.id, label: s.name }))}
              onChange={(event) =>
                // Items belong to the store: pick them again.
                set({ storeId: event.target.value, lines: [blank()] })
              }
            />
            <Field
              label="Expected date"
              name="expectedDate"
              type="date"
              value={form.expectedDate}
              error={problems.expectedDate}
              onChange={(event) => set({ expectedDate: event.target.value })}
              className="num max-lg:h-11"
            />
          </div>
          <Field
            label="Note to the supplier (optional)"
            name="note"
            value={form.note}
            maxLength={200}
            autoComplete="off"
            placeholder="e.g. Deliver to the back gate before 10am"
            error={problems.note}
            onChange={(event) => set({ note: event.target.value })}
            className="max-lg:h-11"
          />
        </Card>
        <Card className="flex flex-col gap-4 p-5">
          <OrderLines
            lines={form.lines}
            items={store?.items ?? []}
            problems={problems}
            onLine={(key, change) =>
              set({ lines: form.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) })
            }
            onAdd={() => set({ lines: [...form.lines, blank()] })}
            onRemove={(key) => set({ lines: form.lines.filter((l) => l.key !== key) })}
          />
          <p className="num flex justify-between gap-3 rounded-md bg-surface-2 px-4 py-3 text-md font-semibold">
            <span>Total</span>
            <span>{naira(total)}</span>
          </p>
          <p className="text-sm text-text-2" aria-live="polite">
            {within
              ? "As the owner, it's approved when you submit and marked self-approved on your daily report."
              : owner
                ? `Above your ${naira(data.myLimit ?? '0.00')} limit: someone whose limit covers it approves it.`
                : 'You raised this order, so someone else approves it: the GM, finance or the owner.'}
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
        name={order?.number ?? 'this order'}
        onDiscard={() => setDone(true)}
      />
    </div>
  )
}
