// An order's lines (Ordered, Received, To come, price and value) and its receipts (GRN, who received
// it, the delivery note photo behind a short-lived link, and the bill against it).
import { useMutation } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { dec, type GoodsReceipt, type PurchaseOrderDetail } from '@vento/shared'
import { Camera, ReceiptText } from 'lucide-react'
import { TD, TH } from '@/components/settings/table-styles'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { StatusBadge } from '@/components/ui/status-badge'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { naira, shortDate, unitsWords } from './format'

export function OrderLinesCard({ order }: { order: PurchaseOrderDetail }) {
  const receiving = order.receipts.length > 0
  return (
    <Card className="overflow-hidden">
      <h2 className="border-b border-border px-5 py-3 font-semibold">Lines</h2>
      <ScrollRegion label="Order lines" className="md:overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-left max-md:block">
          <thead className="max-md:sr-only">
            <tr>
              <th scope="col" className={cn(TH, 'pl-5')}>
                Item
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                Ordered
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                Received
              </th>
              <th scope="col" className={cn(TH, 'text-right')}>
                To come
              </th>
              <th scope="col" className={cn(TH, 'pr-5 text-right')}>
                Value
              </th>
            </tr>
          </thead>
          <tbody className="max-md:block max-md:divide-y max-md:divide-border">
            {order.lines.map((line) => {
              const left = dec(line.toCome).greaterThan(0)
              return (
                <tr
                  key={line.id}
                  className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-1 max-md:px-4 max-md:py-3 md:[&>td]:border-b md:[&>td]:border-border md:last:[&>td]:border-0"
                >
                  <td className={cn(TD, 'pl-5 max-md:grow')}>
                    <span className="block font-medium">{line.name}</span>
                    <span className="num block text-sm text-text-2">
                      {`${naira(line.price)} per ${line.purchaseUnit}`}
                    </span>
                  </td>
                  <td className={cn(TD, 'num text-right whitespace-nowrap max-md:hidden')}>
                    {unitsWords(line.quantity, line.purchaseUnit)}
                  </td>
                  <td className={cn(TD, 'num text-right whitespace-nowrap max-md:hidden')}>
                    {unitsWords(line.received, line.purchaseUnit)}
                  </td>
                  <td
                    className={cn(
                      TD,
                      'num text-right whitespace-nowrap max-md:hidden',
                      left && receiving ? 'font-medium text-am' : 'text-text-2',
                    )}
                  >
                    {left ? unitsWords(line.toCome, line.purchaseUnit) : '—'}
                  </td>
                  <td className={cn(TD, 'num pr-5 text-right font-medium whitespace-nowrap')}>
                    {naira(line.value)}
                  </td>
                  {/* Phones: the three quantities in one line under the item. */}
                  <td className="num text-sm text-text-2 max-md:basis-full md:hidden">
                    {[
                      `Ordered ${unitsWords(line.quantity, line.purchaseUnit)}`,
                      `received ${quantityOnly(line.received)}`,
                      left ? `${quantityOnly(line.toCome)} to come` : 'all in',
                    ].join(' · ')}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </ScrollRegion>
      <p className="num flex justify-between gap-3 border-t border-border bg-surface-2 px-5 py-3 font-semibold">
        <span>Total</span>
        <span>{naira(order.total)}</span>
      </p>
    </Card>
  )
}

const quantityOnly = (quantity: string) => dec(quantity).toString()

export function ReceiptsCard({ order }: { order: PurchaseOrderDetail }) {
  if (order.receipts.length === 0) return null
  return (
    <Card className="overflow-hidden">
      <h2 className="border-b border-border px-5 py-3 font-semibold">Received</h2>
      <ul className="divide-y divide-border">
        {order.receipts.map((receipt) => (
          <ReceiptRow key={receipt.id} receipt={receipt} />
        ))}
      </ul>
    </Card>
  )
}

function ReceiptRow({ receipt }: { receipt: GoodsReceipt }) {
  const photo = useMutation({
    mutationFn: () => api.purchaseOrders.receiptPhoto({ receiptId: receipt.id }),
    onSuccess: (link) => window.open(link.url, '_blank', 'noopener'),
  })
  return (
    <li className="flex flex-col gap-2 px-5 py-3">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
        <span className="min-w-0 grow">
          <span className="block font-medium">{receipt.number}</span>
          <span className="num block text-sm text-text-2">
            {[
              shortDate(receipt.businessDate),
              `received by ${receipt.receivedByName}`,
              receipt.deliveryNote ? `delivery note ${receipt.deliveryNote}` : null,
              receipt.journalNumber,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <span className="num font-medium whitespace-nowrap">{naira(receipt.value)}</span>
      </div>
      <ul className="num flex flex-col gap-0.5 text-sm text-text-2">
        {receipt.lines.map((line) => (
          <li key={line.name} className="flex flex-wrap items-center gap-2">
            {`${line.name} · ${unitsWords(line.quantity, line.purchaseUnit)} · ${naira(line.value)}`}
            {line.over ? <StatusBadge tone="amber">Over order</StatusBadge> : null}
          </li>
        ))}
      </ul>
      {receipt.overReason ? (
        <p className="text-sm text-text-2">{`Over order: ${receipt.overReason}`}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="max-lg:h-11"
          loading={photo.isPending}
          onClick={() => photo.mutate()}
        >
          <Camera className="size-4" aria-hidden="true" />
          Delivery note photo
        </Button>
        {receipt.bill ? (
          <Link
            to="/finance/bills/$billId"
            params={{ billId: receipt.bill.id }}
            className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
          >
            <ReceiptText className="size-4" aria-hidden="true" />
            {`Bill ${receipt.bill.supplierInvoiceNumber}`}
          </Link>
        ) : (
          <span className="text-sm text-text-3">Not billed yet</span>
        )}
      </div>
      {photo.error ? (
        <p role="alert" className="text-sm text-ro">
          {problemMessage(photo.error)}
        </p>
      ) : null}
    </li>
  )
}
