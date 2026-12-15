// One purchase order (spec: stage-5-purchase-orders.md, "Pages"): who it's to, where it stands, its
// lines with Ordered, Received and To come, and its receipts with their delivery note photo and
// bill. The actions are the ones the person may take now: Edit and Submit a draft, Send, Receive,
// Cancel order and Close order.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { expectedWords, newId, type PurchaseOrderDetail } from '@vento/shared'
import { Ban, ChevronLeft, Clock, PackageCheck, Pencil, Send, Truck, WifiOff } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { naira, orderBadge, orderStanding, shortDate } from './format'
import { OrderLinesCard, ReceiptsCard } from './order-parts'
import type { OrderSearch } from './search'

const SendDialog = lazy(() => import('./order-actions').then((m) => ({ default: m.SendDialog })))
const CancelOrderDialog = lazy(() =>
  import('./order-actions').then((m) => ({ default: m.CancelOrderDialog })),
)
const CloseOrderDialog = lazy(() =>
  import('./order-actions').then((m) => ({ default: m.CloseOrderDialog })),
)

type Props = {
  orderId: string
  search: OrderSearch
  onSearch: (patch: OrderSearch, push?: boolean) => void
}

export function OrderPage({ orderId, search, onSearch }: Props) {
  const order = useQuery({
    ...orpc.purchaseOrders.get.queryOptions({ input: { orderId } }),
    retry: (count, error) => errorCode(error) !== 'ORDER_NOT_FOUND' && count < 2,
  })
  useScopedTitle(order.data?.number ?? 'Purchase order')
  if (order.isPending) return <RowsSkeleton rows={6} label="Loading the order" />
  if (!order.data) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        {errorCode(order.error) === 'ORDER_NOT_FOUND' ? (
          <p className="font-medium">This order doesn't exist or isn't at a hotel you work at.</p>
        ) : (
          <>
            <p className="font-medium">Couldn't load the order.</p>
            <LoadError onRetry={() => order.refetch()} retrying={order.isFetching} />
          </>
        )}
      </div>
    )
  }
  return <OrderView order={order.data} search={search} onSearch={onSearch} />
}

function BackLink() {
  return (
    <Link
      to="/stores/orders"
      className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
    >
      <ChevronLeft className="size-4" aria-hidden="true" />
      Purchase orders
    </Link>
  )
}

function OrderView({
  order,
  search,
  onSearch,
}: { order: PurchaseOrderDetail } & Omit<Props, 'orderId'>) {
  const online = useOnline()
  const navigate = useNavigate()
  const client = useQueryClient()
  const badge = orderBadge(order.status)
  const submit = useMutation({
    mutationFn: () =>
      api.purchaseOrders.submit({
        orderId: order.id,
        version: order.version,
        idempotencyKey: newId(),
      }),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.purchaseOrders.key() })
      toast.success(
        saved.status === 'approved'
          ? `${saved.number} approved`
          : `${saved.number} sent to ${saved.approval?.approverName ?? 'the approver'}`,
      )
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const close = () => onSearch({ dialog: undefined })
  const disabled = !online
  const title = online ? undefined : 'Changes need a connection.'
  const can = order.can
  return (
    <div className="flex flex-col gap-5">
      <BackLink />
      <PageHeader
        title={`${order.number ?? 'Draft order'} · ${order.supplier.name}`}
        badge={<StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>}
        description={
          <span className="num">
            {[
              order.storeName,
              `Ordered ${shortDate(order.orderDate)} by ${order.raisedByName}`,
              expectedWords(order.expectedDate),
              naira(order.total),
            ].join(' · ')}
          </span>
        }
        actions={
          <>
            {can.cancel ? (
              <Button
                variant="danger"
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                onClick={() => onSearch({ dialog: 'cancel' }, true)}
              >
                <Ban className="size-4" aria-hidden="true" />
                Cancel order
              </Button>
            ) : null}
            {can.close ? (
              <Button
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                onClick={() => onSearch({ dialog: 'close' }, true)}
              >
                Close order
              </Button>
            ) : null}
            {can.edit ? (
              <Button
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                onClick={() =>
                  void navigate({
                    to: '/stores/orders/$orderId/edit',
                    params: { orderId: order.id },
                  })
                }
              >
                <Pencil className="size-4" aria-hidden="true" />
                Edit
              </Button>
            ) : null}
            {can.send ? (
              <Button
                variant={can.receive && order.status !== 'approved' ? 'default' : 'primary'}
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                onClick={() => onSearch({ dialog: 'send' }, true)}
              >
                <Truck className="size-4" aria-hidden="true" />
                {order.sent ? 'Send again' : 'Send'}
              </Button>
            ) : null}
            {can.submit ? (
              <Button
                variant="primary"
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                loading={submit.isPending}
                onClick={() => submit.mutate()}
              >
                <Send className="size-4" aria-hidden="true" />
                Submit
              </Button>
            ) : null}
            {can.receive ? (
              <Button
                variant={order.status === 'approved' ? 'default' : 'primary'}
                size="lg"
                className="max-lg:h-11"
                disabled={disabled}
                title={title}
                onClick={() =>
                  void navigate({
                    to: '/stores/orders/$orderId/receive',
                    params: { orderId: order.id },
                  })
                }
              >
                <PackageCheck className="size-4" aria-hidden="true" />
                Receive
              </Button>
            ) : null}
          </>
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Showing the order as last loaded; receiving needs a connection.
        </p>
      ) : null}
      <Standing order={order} />
      <OrderLinesCard order={order} />
      <ReceiptsCard order={order} />
      {search.dialog ? (
        <Suspense fallback={null}>
          {search.dialog === 'send' && can.send ? (
            <SendDialog order={order} onClose={close} />
          ) : search.dialog === 'cancel' && can.cancel ? (
            <CancelOrderDialog order={order} onClose={close} />
          ) : search.dialog === 'close' && can.close ? (
            <CloseOrderDialog order={order} onClose={close} />
          ) : null}
        </Suspense>
      ) : null}
    </div>
  )
}

// Where the order stands, in a line: waiting for whom, declined with the comment, sent how.
function Standing({ order }: { order: PurchaseOrderDetail }) {
  if (order.status === 'pending_approval') {
    return (
      <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
        <Clock className="size-4 flex-none" aria-hidden="true" />
        {`${orderStanding(order)}. ${order.approval?.approverName ?? 'They'} answers in the approvals inbox.`}
      </p>
    )
  }
  const facts = [
    order.declined && order.status === 'draft'
      ? `Declined by ${order.declined.byName}: “${order.declined.comment}”`
      : null,
    order.approvedByName ? `Approved by ${order.approvedByName}` : null,
    order.sent
      ? `${order.sent.method === 'email' ? 'Emailed' : 'Printed and sent'} by ${order.sent.byName}`
      : null,
    order.status === 'cancelled' || order.status === 'closed' ? orderStanding(order) : null,
    order.note ? `Note: ${order.note}` : null,
  ].filter(Boolean)
  if (facts.length === 0) return null
  return (
    <ul className="flex flex-col gap-1 text-sm text-text-2">
      {facts.map((fact) => (
        <li key={fact}>{fact}</li>
      ))}
    </ul>
  )
}
