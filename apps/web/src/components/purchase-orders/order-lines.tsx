// The lines of a purchase order being raised: item (stocked in the chosen store; items below their
// reorder level marked), quantity in the item's purchase unit, price per purchase unit, and the
// line's value, then the total. One fieldset per line, so a phone shows them as cards.
import { lineValue, type OrderOptions } from '@vento/shared'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { naira, priceOf, quantityOf, unitsWords } from './format'

export type FormLine = { key: string; storeItemId: string; quantity: string; price: string }
type Item = OrderOptions['stores'][number]['items'][number]

type Props = {
  lines: FormLine[]
  items: readonly Item[]
  problems: Record<string, string>
  onLine: (key: string, change: Partial<FormLine>) => void
  onAdd: () => void
  onRemove: (key: string) => void
}

export const lineValueOf = (line: FormLine) => {
  const quantity = quantityOf(line.quantity)
  const price = priceOf(line.price)
  return quantity && price ? lineValue(quantity, price) : '0.00'
}

export function OrderLines({ lines, items, problems, onLine, onAdd, onRemove }: Props) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 font-semibold">Items</legend>
      {problems.lines ? (
        <p className="text-sm text-ro" role="alert">
          {problems.lines}
        </p>
      ) : null}
      {lines.map((line, index) => {
        const item = items.find((i) => i.storeItemId === line.storeItemId)
        const taken = new Set(lines.filter((l) => l.key !== line.key).map((l) => l.storeItemId))
        return (
          <fieldset
            key={line.key}
            aria-label={`Line ${index + 1}`}
            className="flex flex-col gap-3 rounded-md border border-border p-3"
          >
            <SelectField
              label="Item"
              value={line.storeItemId}
              placeholder={items.length ? 'Pick an item' : 'Pick the store first'}
              error={problems[`lines.${index}.storeItemId`]}
              options={items
                .filter((i) => !taken.has(i.storeItemId))
                .map((i) => ({
                  value: i.storeItemId,
                  label: i.below ? `${i.name} · below reorder level` : i.name,
                }))}
              onChange={(event) => onLine(line.key, { storeItemId: event.target.value })}
            />
            <div className="grid gap-3 items-start sm:grid-cols-3">
              <Field
                label="Quantity"
                value={line.quantity}
                inputMode="decimal"
                autoComplete="off"
                {...(item ? { suffix: item.purchaseUnit } : {})}
                hint={
                  item && item.perPurchase !== '1.000'
                    ? `1 ${item.purchaseUnit} = ${unitsWords(item.perPurchase, item.issueUnit)}`
                    : undefined
                }
                error={problems[`lines.${index}.quantity`]}
                onChange={(event) => onLine(line.key, { quantity: event.target.value })}
                className="num max-lg:h-11"
              />
              <Field
                label={item ? `Price per ${item.purchaseUnit}` : 'Price'}
                value={line.price}
                inputMode="decimal"
                autoComplete="off"
                prefix="₦"
                error={problems[`lines.${index}.price`]}
                onChange={(event) => onLine(line.key, { price: event.target.value })}
                className="num max-lg:h-11"
              />
              <p className="num flex flex-col gap-1.5">
                <span className="text-sm font-medium text-text-2">Value</span>
                <span className="font-medium">{naira(lineValueOf(line))}</span>
              </p>
            </div>
            {lines.length > 1 ? (
              <Button
                variant="ghost"
                size="sm"
                className="self-start max-lg:h-11"
                onClick={() => onRemove(line.key)}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                Remove line {index + 1}
              </Button>
            ) : null}
          </fieldset>
        )
      })}
      {lines.length < Math.min(items.length, 50) ? (
        <Button className="self-start max-lg:h-11" onClick={onAdd}>
          <Plus className="size-4" aria-hidden="true" />
          Add item
        </Button>
      ) : null}
    </fieldset>
  )
}
