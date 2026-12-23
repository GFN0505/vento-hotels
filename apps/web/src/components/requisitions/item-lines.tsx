// The lines of a requisition or a transfer: an item stocked in the chosen store and a quantity in
// its issue unit, with what the store holds under it (D35/D39). One fieldset per line, so a phone
// shows them as cards.
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { stockWords } from './format'
import type { StockByItem } from './use-stock-check'

export type ItemLine = { key: string; storeItemId: string; quantity: string }
type Item = { storeItemId: string; name: string; issueUnit: string }

type Props = {
  lines: ItemLine[]
  items: readonly Item[]
  problems: Record<string, string>
  onLine: (key: string, change: Partial<ItemLine>) => void
  onAdd: () => void
  onRemove: (key: string) => void
  // What the store holds for each line, and its name for the warning.
  stock?: StockByItem
  storeName?: string
}

export function ItemLines(props: Props) {
  const { lines, items, problems, onLine, onAdd, onRemove, stock, storeName = 'store' } = props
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
        const held = item
          ? stockWords(stock?.get(item.storeItemId), item.issueUnit, storeName)
          : undefined
        return (
          <fieldset
            key={line.key}
            aria-label={`Line ${index + 1}`}
            className="flex flex-col gap-3 rounded-md border border-border p-3"
          >
            <div className="grid gap-3 items-start sm:grid-cols-3">
              <SelectField
                label="Item"
                value={line.storeItemId}
                placeholder={items.length ? 'Pick an item' : 'Pick the store first'}
                error={problems[`lines.${index}.storeItemId`]}
                options={items
                  .filter((i) => !taken.has(i.storeItemId))
                  .map((i) => ({ value: i.storeItemId, label: i.name }))}
                onChange={(event) => onLine(line.key, { storeItemId: event.target.value })}
              />
              <Field
                label="Quantity"
                value={line.quantity}
                inputMode="decimal"
                autoComplete="off"
                {...(item ? { suffix: item.issueUnit } : {})}
                hint={
                  held ? (
                    <span className={held.short ? 'font-medium text-am' : undefined}>
                      {held.text}
                    </span>
                  ) : undefined
                }
                error={problems[`lines.${index}.quantity`]}
                onChange={(event) => onLine(line.key, { quantity: event.target.value })}
                className="num max-lg:h-11"
              />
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
