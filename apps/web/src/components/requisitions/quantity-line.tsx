// One line on the phone's issue or receive screen: the item, what was asked or sent, and a large
// box for what goes now, with a one-tap fill of all of it.
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/field'
import { cn } from '@/lib/cn'
import { plain } from './format'

type Props = {
  id: string
  name: string
  facts: string
  label: string
  note: string
  warn: boolean
  error: string | undefined
  all: string
  unit: string
  typed: string
  onType: (text: string) => void
}

export function QuantityLine(props: Props) {
  const { id, name, facts, label, note, warn, error, all, unit, typed, onType } = props
  const box = `qty-${id}`
  return (
    <li className="flex flex-col gap-3 px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium">{name}</span>
        <span className="num text-sm text-text-2">{facts}</span>
      </div>
      <div className="flex items-center gap-3">
        <label htmlFor={box} className="min-w-0 grow">
          <span className="block text-sm font-medium">{label}</span>
          <span
            className={cn(
              'num block text-sm',
              error ? 'text-ro' : warn ? 'font-medium text-am' : 'text-text-2',
            )}
          >
            {error ?? note}
          </span>
        </label>
        {Number(all) > 0 && typed.trim() === '' ? (
          <Button size="sm" className="h-11" onClick={() => onType(plain(all))}>
            {`All ${plain(all)}`}
          </Button>
        ) : null}
        <span className="relative">
          <Input
            id={box}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            aria-invalid={error ? true : undefined}
            value={typed}
            onChange={(event) => onType(event.target.value)}
            className="num h-12 w-28 pr-12 text-right text-lg"
          />
          <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-sm text-text-3">
            {unit.length > 7 ? '' : unit}
          </span>
        </span>
      </div>
    </li>
  )
}
