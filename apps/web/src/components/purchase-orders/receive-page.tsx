// Receive at the gate (spec: stage-5-purchase-orders.md, "User flow" 4; design #44), phone first:
// each line with Ordered, already Received and an empty Received now box in its purchase unit; the
// Delivery note photo (required) and the supplier's delivery note number; a reason when more came
// than is still to come; then Receive with the receiver's PIN. The price is the ordered price: it
// isn't changed at the gate. What was typed stays on the phone until it is received.
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { dec, lineValue, RECEIVABLE_STATUSES, toAmount } from '@vento/shared'
import { ChevronLeft, PackageCheck, WifiOff } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { naira, overToCome, quantityOf, shortDate } from './format'
import { ReceiveLine } from './receive-line'
import { DeliveryPhoto } from './receive-photo'
import { ReceiveDialog } from './receive-pin'
import { useReceiveDraft } from './use-receive-draft'

export function ReceivePage({ orderId }: { orderId: string }) {
  const online = useOnline()
  const navigate = useNavigate()
  const order = useQuery(orpc.purchaseOrders.get.queryOptions({ input: { orderId } }))
  const { draft, update, clear } = useReceiveDraft(orderId)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string>()
  const [asking, setAsking] = useState(false)
  useScopedTitle(order.data?.number ? `Receive ${order.data.number}` : 'Receive')

  if (order.isPending) return <RowsSkeleton rows={5} label="Loading the order" />
  if (!order.data) {
    return (
      <div className="flex flex-col gap-3">
        <p className="font-medium">{problemMessage(order.error)}</p>
        {errorCode(order.error) ? null : (
          <LoadError onRetry={() => order.refetch()} retrying={order.isFetching} />
        )}
      </div>
    )
  }
  const data = order.data
  const back = (
    <Link
      to="/stores/orders/$orderId"
      params={{ orderId }}
      className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
    >
      <ChevronLeft className="size-4" aria-hidden="true" />
      {data.number ?? 'The order'}
    </Link>
  )
  if (!data.can.receive || !RECEIVABLE_STATUSES.includes(data.status)) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        <p className="font-medium">
          {data.status === 'cancelled' || data.status === 'closed'
            ? `${data.number} is ${data.status}. Nothing more can be received on it.`
            : data.status === 'received'
              ? `Everything on ${data.number} has been received.`
              : "You can't receive on this order."}
        </p>
      </div>
    )
  }
  const entered = data.lines
    .map((line) => ({ line, now: quantityOf(draft.quantities[line.id] ?? '') }))
    .filter((e) => e.now !== undefined && dec(e.now).greaterThan(0))
  const over = entered.some((e) => overToCome(e.now, e.line.toCome))
  const value = toAmount(
    entered.reduce((sum, e) => sum.plus(lineValue(e.now ?? '0', e.line.price)), dec('0')),
  )
  // Every missing or wrong item at once (D38), each beside its field, before the PIN.
  const review = () => {
    const found: Record<string, string> = {}
    for (const line of data.lines) {
      const typed = draft.quantities[line.id]?.trim()
      if (typed && !quantityOf(typed)) found[line.id] = 'A number, 0 or more'
    }
    if (over && draft.overReason.trim().length < 3)
      found.overReason = 'Say why more came than ordered'
    if (entered.length === 0 && Object.keys(found).length === 0)
      found.lines = 'Enter what arrived on at least one line.'
    if (!draft.photo) found.photo = 'Take a photo of the delivery note.'
    setProblems(found)
    if (Object.keys(found).length > 0) {
      const count = Object.keys(found).length
      setProblem(
        count === 1 ? (Object.values(found)[0] ?? '') : `Check the ${count} things marked in red.`,
      )
      return
    }
    setProblem(undefined)
    setAsking(true)
  }
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      {back}
      <PageHeader
        title={`Receive ${data.number}`}
        description={`${data.supplier.name} · ${data.storeName} · ordered ${shortDate(data.orderDate)} by ${data.raisedByName}`}
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. What you type stays on this device; receive once you're back online.
        </p>
      ) : null}
      <Card className="overflow-hidden">
        <h2 className="border-b border-border px-5 py-3 font-semibold">What arrived</h2>
        {problems.lines ? (
          <p className="border-b border-border px-5 py-2 text-sm text-ro">{problems.lines}</p>
        ) : null}
        <ul className="divide-y divide-border">
          {data.lines.map((line) => (
            <ReceiveLine
              key={line.id}
              line={line}
              typed={draft.quantities[line.id] ?? ''}
              error={problems[line.id]}
              onType={(text) => update({ quantities: { ...draft.quantities, [line.id]: text } })}
            />
          ))}
        </ul>
      </Card>
      <Card className="flex flex-col gap-4 p-5">
        <DeliveryPhoto
          photo={draft.photo}
          error={problems.photo}
          onPhoto={(photo) => {
            update({ photo })
            if (photo) setProblems(({ photo: _, ...rest }) => rest)
          }}
        />
        <Field
          label="Supplier's delivery note number (optional)"
          value={draft.deliveryNote}
          maxLength={40}
          autoComplete="off"
          onChange={(event) => update({ deliveryNote: event.target.value })}
          className="num max-lg:h-11"
        />
        {over ? (
          <Field
            label="Why did more come than ordered?"
            value={draft.overReason}
            maxLength={200}
            autoComplete="off"
            hint="Recorded with your name and shown to the owner."
            error={problems.overReason}
            onChange={(event) => update({ overReason: event.target.value })}
            className="max-lg:h-11"
          />
        ) : null}
      </Card>
      {problem ? (
        <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
          {problem}
        </p>
      ) : null}
      <div className="sticky bottom-0 z-20 -mx-4 flex items-center gap-3 border-t border-border bg-surface px-4 py-3 sm:-mx-6 sm:px-6">
        <span className="num grow">
          <span className="block text-sm text-text-2">Received value</span>
          <span className="block font-semibold">{naira(value)}</span>
        </span>
        <Button
          variant="primary"
          size="lg"
          className="h-12 px-6"
          disabled={!online}
          onClick={review}
        >
          <PackageCheck className="size-4" aria-hidden="true" />
          Receive
        </Button>
      </div>
      {asking ? (
        <ReceiveDialog
          body={{
            orderId,
            lines: entered.map((e) => ({ orderLineId: e.line.id, quantity: e.now ?? '0' })),
            ...(draft.photo
              ? { photo: { contentType: 'image/jpeg', data: draft.photo.base64 } }
              : {}),
            ...(draft.deliveryNote.trim() ? { deliveryNote: draft.deliveryNote.trim() } : {}),
            ...(over ? { overReason: draft.overReason.trim() } : {}),
          }}
          value={value}
          lines={entered.length}
          onClose={() => setAsking(false)}
          onDone={(saved) => {
            clear()
            const grn = saved.receipts.at(-1)?.number ?? 'Delivery'
            toast.success(
              saved.status === 'received'
                ? `${grn} received. ${saved.number} is complete`
                : `${grn} received. The rest stays open on ${saved.number}`,
            )
            void navigate({ to: '/stores/orders/$orderId', params: { orderId }, replace: true })
          }}
        />
      ) : null}
    </div>
  )
}
