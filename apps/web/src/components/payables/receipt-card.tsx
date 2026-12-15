// A bill against a goods received note (Stage 5 brick 10): the receipt and its order, each line
// received at the ordered price beside what the bill says, and "₦… above what was received at the
// ordered price" when the bill is above it (the exception bill_over_order).
import { Link } from '@tanstack/react-router'
import { aboveReceivedWords, type BillDetail, dec } from '@vento/shared'
import { PackageCheck } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/cn'
import { unitsWords } from '../purchase-orders/format'
import { naira } from './format'

export function ReceiptCard({ bill }: { bill: BillDetail }) {
  const receipt = bill.receipt
  if (!receipt) return null
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-5 py-3">
        <PackageCheck className="size-4 flex-none text-text-2" aria-hidden="true" />
        <h2 className="grow font-semibold">{`Against ${receipt.number}`}</h2>
        <Link
          to="/stores/orders/$orderId"
          params={{ orderId: receipt.orderId }}
          className="inline-flex min-h-11 items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
        >
          {receipt.orderNumber}
        </Link>
      </div>
      <ul className="divide-y divide-border">
        {receipt.lines.map((line) => {
          const more = dec(line.billed).greaterThan(line.value)
          return (
            <li key={line.id} className="num flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3">
              <span className="min-w-0 grow">
                <span className="block font-medium">{line.name}</span>
                <span className="block text-sm text-text-2">
                  {`${unitsWords(line.quantity, line.purchaseUnit)} received · ${naira(line.value)}`}
                </span>
              </span>
              <span className={cn('font-medium whitespace-nowrap', more && 'text-am')}>
                {`Billed ${naira(line.billed)}`}
              </span>
            </li>
          )
        })}
      </ul>
      {bill.overOrder ? (
        <p className="border-t border-border bg-am-bg px-5 py-3 text-sm font-medium text-am">
          {aboveReceivedWords(bill.overOrder)}
        </p>
      ) : (
        <p className="num border-t border-border px-5 py-3 text-sm text-text-2">
          {`Received at the ordered price ${naira(receipt.value)}`}
        </p>
      )}
    </Card>
  )
}
