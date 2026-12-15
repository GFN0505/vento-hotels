// An order's dialogs (spec: stage-5-purchase-orders.md, "Send", "Cancel", "Order status after a
// receipt"): Send by email to the supplier or Print and Mark as sent; Cancel order and Close order,
// each with a reason that is recorded with the person's name.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { PurchaseOrderDetail } from '@vento/shared'
import { Mail, Printer } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

type Props = { order: PurchaseOrderDetail; onClose: () => void }

export function SendDialog({ order, onClose }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const [printed, setPrinted] = useState(false)
  const name = order.number ?? 'the order'
  const send = useMutation({
    mutationFn: (method: 'email' | 'print') =>
      api.purchaseOrders.send({ orderId: order.id, method }),
    onSuccess: (_, method) => {
      void client.invalidateQueries({ queryKey: orpc.purchaseOrders.key() })
      toast.success(
        method === 'email' ? `${name} emailed to ${order.supplier.name}` : `${name} marked as sent`,
      )
      onClose()
    },
  })
  const print = useMutation({
    mutationFn: () => api.purchaseOrders.printLink({ orderId: order.id }),
    onSuccess: ({ url }) => {
      window.open(url, '_blank', 'noopener')
      setPrinted(true)
    },
  })
  const error = send.error ?? print.error
  return (
    <Dialog
      open
      onClose={() => (send.isPending ? undefined : onClose())}
      title={`Send ${name}`}
      description={`To ${order.supplier.name}. Sending again doesn't change the order.`}
      footer={
        <>
          <Button onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          {printed || !order.supplier.email ? (
            <Button
              variant={order.supplier.email ? 'default' : 'primary'}
              disabled={!online || send.isPending}
              loading={send.isPending && send.variables === 'print'}
              onClick={() => send.mutate('print')}
            >
              Mark as sent
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {order.supplier.email ? (
          <Button
            variant="primary"
            size="lg"
            className="max-lg:h-11"
            disabled={!online || send.isPending}
            loading={send.isPending && send.variables === 'email'}
            onClick={() => send.mutate('email')}
          >
            <Mail className="size-4" aria-hidden="true" />
            {`Email the PDF to ${order.supplier.email}`}
          </Button>
        ) : (
          <p className="text-sm text-text-2">
            {`${order.supplier.name} has no email. Print the order, give it to them, then mark it as sent.`}
          </p>
        )}
        <Button
          size="lg"
          className="max-lg:h-11"
          disabled={!online || print.isPending}
          loading={print.isPending}
          onClick={() => print.mutate()}
        >
          <Printer className="size-4" aria-hidden="true" />
          Print
        </Button>
        {error ? (
          <p role="alert" className="text-sm text-ro">
            {problemMessage(error)}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}

export function CancelOrderDialog({ order, onClose }: Props) {
  const client = useQueryClient()
  const cancel = useMutation({
    mutationFn: (reason: string) => api.purchaseOrders.cancel({ orderId: order.id, reason }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: orpc.purchaseOrders.key() })
      toast.success(`${order.number ?? 'Order'} cancelled`)
      onClose()
    },
  })
  return (
    <ReasonDialog
      open
      title={`Cancel ${order.number ?? 'this order'}?`}
      description={
        order.status === 'pending_approval'
          ? 'The approval request is withdrawn. Nothing can be received on it after this.'
          : "Nothing can be received on it after this. Tell the supplier if they've seen it."
      }
      label="Reason"
      confirmLabel="Cancel order"
      destructive
      maxLength={200}
      pending={cancel.isPending}
      error={cancel.error ? problemMessage(cancel.error) : undefined}
      onConfirm={(reason) => cancel.mutate(reason)}
      onClose={onClose}
    />
  )
}

export function CloseOrderDialog({ order, onClose }: Props) {
  const client = useQueryClient()
  const close = useMutation({
    mutationFn: (reason: string) => api.purchaseOrders.close({ orderId: order.id, reason }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: orpc.purchaseOrders.key() })
      toast.success(`${order.number ?? 'Order'} closed`)
      onClose()
    },
  })
  return (
    <ReasonDialog
      open
      title={`Close ${order.number ?? 'this order'}?`}
      description="What is still to come is not expected any more. What was received stays."
      label="Reason"
      confirmLabel="Close order"
      maxLength={200}
      pending={close.isPending}
      error={close.error ? problemMessage(close.error) : undefined}
      onConfirm={(reason) => close.mutate(reason)}
      onClose={onClose}
    />
  )
}
