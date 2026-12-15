// New transfer (spec: stage-5-requisitions.md, "User flow" 4): from one of this hotel's stores, to
// another store here or at another hotel of the same company, with the items and quantities; Send
// with the sender's PIN. The stock leaves the store at once and reads On the way until received.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { newId, sendTransferSchema } from '@vento/shared'
import { ChevronLeft, Send } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { LeaveConfirm } from '@/components/hotels/leave-confirm'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { quantityOf } from './format'
import { type ItemLine, ItemLines } from './item-lines'
import { PinConfirm } from './pin-confirm'

type Form = { fromStoreId: string; toStoreId: string; note: string; lines: ItemLine[] }

const blank = (): ItemLine => ({ key: newId(), storeItemId: '', quantity: '' })
const EMPTY: Form = { fromStoreId: '', toStoreId: '', note: '', lines: [blank()] }

const inputOf = (form: Form) => ({
  fromStoreId: form.fromStoreId,
  toStoreId: form.toStoreId,
  note: form.note.trim() || undefined,
  lines: form.lines.map((l) => ({
    storeItemId: l.storeItemId,
    quantity: quantityOf(l.quantity) ?? l.quantity,
  })),
})

function check(form: Form): Record<string, string> {
  const problems: Record<string, string> = {}
  if (!form.fromStoreId) problems.fromStoreId = 'Pick the store it leaves'
  if (!form.toStoreId) problems.toStoreId = 'Pick the store it goes to'
  else if (form.toStoreId === form.fromStoreId) problems.toStoreId = 'Pick another store'
  form.lines.forEach((l, i) => {
    if (!l.storeItemId) problems[`lines.${i}.storeItemId`] = 'Pick the item'
  })
  const parsed = sendTransferSchema.safeParse({
    ...inputOf(form),
    pin: '0000',
    idempotencyKey: newId(),
  })
  if (parsed.success) return problems
  for (const issue of parsed.error.issues) {
    const key = issue.path.join('.')
    if (key.endsWith('StoreId') || key.endsWith('storeItemId')) continue
    problems[key] ??= issue.message
  }
  return problems
}

export function TransferForm({ propertyId }: { propertyId: string }) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [form, setForm] = useState(EMPTY)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [asking, setAsking] = useState(false)
  const [done, setDone] = useState(false)
  const options = useQuery(orpc.transfers.options.queryOptions({ input: { propertyId } }))
  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }))
  const dirty = !done && JSON.stringify(form) !== JSON.stringify(EMPTY)

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const found = check(form)
    setProblems(found)
    if (Object.keys(found).length > 0) {
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>(`#${CSS.escape(formId)} [aria-invalid="true"]`)
          ?.focus(),
      )
      return
    }
    setAsking(true)
  }

  if (options.isPending) return <RowsSkeleton rows={6} label="Loading the transfer form" />
  if (!options.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">{problemMessage(options.error)}</p>
        <LoadError onRetry={() => options.refetch()} retrying={options.isFetching} />
      </div>
    )
  }
  const data = options.data
  const from = data.stores.find((s) => s.id === form.fromStoreId)
  const to = data.destinations.find((d) => d.storeId === form.toStoreId)
  return (
    <div className="flex flex-col gap-5">
      <Link
        to="/stores/transfers"
        className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Transfers
      </Link>
      <PageHeader title="New transfer" description={data.hotelName} />
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <Card className="flex flex-col gap-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="From"
              name="fromStoreId"
              value={form.fromStoreId}
              placeholder="The store it leaves"
              error={problems.fromStoreId}
              options={data.stores.map((s) => ({ value: s.id, label: s.name }))}
              onChange={(event) => set({ fromStoreId: event.target.value, lines: [blank()] })}
            />
            <SelectField
              label="To"
              name="toStoreId"
              value={form.toStoreId}
              placeholder="The store it goes to"
              error={problems.toStoreId}
              options={data.destinations
                .filter((d) => d.storeId !== form.fromStoreId)
                .map((d) => ({
                  value: d.storeId,
                  label:
                    d.propertyId === data.propertyId
                      ? d.storeName
                      : `${d.hotelName} · ${d.storeName}`,
                }))}
              hint="Stores of this company's hotels. Another company's need a sale, not a transfer."
              onChange={(event) => set({ toStoreId: event.target.value })}
            />
          </div>
          <Field
            label="Note (optional)"
            name="note"
            value={form.note}
            maxLength={200}
            autoComplete="off"
            placeholder="e.g. On the staff bus, Saturday morning"
            error={problems.note}
            onChange={(event) => set({ note: event.target.value })}
            className="max-lg:h-11"
          />
        </Card>
        <Card className="flex flex-col gap-4 p-5">
          <ItemLines
            lines={form.lines}
            items={from?.items ?? []}
            problems={problems}
            onLine={(key, change) =>
              set({ lines: form.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) })
            }
            onAdd={() => set({ lines: [...form.lines, blank()] })}
            onRemove={(key) => set({ lines: form.lines.filter((l) => l.key !== key) })}
          />
          <p className="text-sm text-text-2">
            It leaves the store when you send it and reads On the way until the other store receives
            it.
          </p>
        </Card>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {!online ? (
            <span className="text-sm text-text-3">Sending needs a connection.</span>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="max-lg:h-11"
            disabled={!online}
          >
            <Send className="size-4" aria-hidden="true" />
            Send
          </Button>
        </div>
      </form>
      {asking ? (
        <PinConfirm
          title="Send"
          description={`${form.lines.length} ${form.lines.length === 1 ? 'line' : 'lines'} from the ${from?.name ?? 'store'} to ${to ? (to.propertyId === data.propertyId ? `the ${to.storeName}` : to.hotelName) : 'the other store'}.`}
          confirmLabel="Send"
          run={(pin, idempotencyKey) =>
            api.transfers.send({ ...inputOf(form), pin, idempotencyKey })
          }
          onClose={() => setAsking(false)}
          onDone={(sent) => {
            setDone(true)
            void client.invalidateQueries({ queryKey: orpc.transfers.key() })
            void client.invalidateQueries({ queryKey: orpc.stores.key() })
            toast.success(`${sent.number} sent`)
            void navigate({
              to: '/stores/transfers/$transferId',
              params: { transferId: sent.id },
              ignoreBlocker: true,
            })
          }}
        />
      ) : null}
      <LeaveConfirm dirty={dirty} name="this transfer" onDiscard={() => setDone(true)} />
    </div>
  )
}
