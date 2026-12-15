// One line at the gate: the item, Ordered · Received · To come, the ordered price, and a large
// Received now box in the purchase unit, with a one-tap fill of what is still to come. More than is
// still to come reads "2 cartons over order" in amber (it needs a reason on the page).
import { dec, type PurchaseOrderLine } from '@vento/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/field'
import { cn } from '@/lib/cn'
import { naira, overToCome, quantityOf, unitsWords } from './format'

type Props = {
  line: PurchaseOrderLine
  typed: string
  error: string | undefined
  onType: (text: string) => void
}

export function ReceiveLine({ line, typed, error, onType }: Props) {
  const id = `receive-${line.id}`
  const now = quantityOf(typed)
  const over = overToCome(now, line.toCome)
  const left = dec(line.toCome).greaterThan(0)
  const note = error
    ? error
    : over && now
      ? `${unitsWords(dec(now).minus(line.toCome).toFixed(3), line.purchaseUnit)} over order`
      : `${naira(line.price)} per ${line.purchaseUnit}`
  return (
    <li className="flex flex-col gap-3 px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium">{line.name}</span>
        <span className="num text-sm text-text-2">
          {[
            `Ordered ${unitsWords(line.quantity, line.purchaseUnit)}`,
            `received ${dec(line.received).toString()}`,
            left ? `${dec(line.toCome).toString()} to come` : 'all in',
          ].join(' · ')}
        </span>
      </div>
      <div className="flex items-center gap-3">
        <label htmlFor={id} className="min-w-0 grow">
          <span className="block text-sm font-medium">Received now</span>
          <span
            className={cn(
              'num block text-sm',
              error ? 'text-ro' : over ? 'font-medium text-am' : 'text-text-2',
            )}
          >
            {note}
          </span>
        </label>
        {left && typed.trim() === '' ? (
          <Button size="sm" className="h-11" onClick={() => onType(dec(line.toCome).toString())}>
            {`All ${dec(line.toCome).toString()}`}
          </Button>
        ) : null}
        <span className="relative">
          <Input
            id={id}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            aria-invalid={error ? true : undefined}
            value={typed}
            onChange={(event) => onType(event.target.value)}
            className="num h-12 w-28 pr-12 text-right text-lg"
          />
          <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-sm text-text-3">
            {line.purchaseUnit.length > 7 ? '' : line.purchaseUnit}
          </span>
        </span>
      </div>
    </li>
  )
}
