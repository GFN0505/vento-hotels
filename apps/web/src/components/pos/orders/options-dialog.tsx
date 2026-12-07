// An item with options (design #11 POSOrder): each modifier group with its rule ("Side · pick 1",
// "Preparation · pick any", required ones marked), each choice with its price, a note for the
// kitchen (60 characters, printed in bold on the ticket), the quantity and Add with the line's
// price. Required groups need a choice before Add.
import {
  type ModifierGroup,
  newId,
  optionPriceWords,
  POS_MAX_QUANTITY,
  POS_NOTE_MAX,
  type PosCheckLine,
  totalWords,
} from '@vento/shared'
import { Minus, Plus } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { cn } from '@/lib/cn'
import {
  type Choices,
  missingChoice,
  previewLine,
  priceAt,
  type SoldItem,
  toggleChoice,
} from './order-model'

type Props = {
  item: SoldItem
  outletId: string
  seat: number | null
  addedByName: string
  onClose: () => void
  onAdd: (line: PosCheckLine | undefined) => Promise<void>
}

const ruleWords = (group: ModifierGroup) =>
  `${group.name} · ${group.rule === 'any' ? 'pick any' : 'pick 1'}`

export function OptionsDialog({ item, outletId, seat, addedByName, onClose, onAdd }: Props) {
  const noteId = useId()
  const [choices, setChoices] = useState<Choices>({})
  const [note, setNote] = useState('')
  const [quantity, setQuantity] = useState(1)
  const [tried, setTried] = useState(false)
  const missing = missingChoice(item.groups, choices)
  const line = previewLine({
    id: newId(),
    item,
    outletId,
    seat,
    quantity,
    choices,
    note: note.trim() || null,
    addedByName,
  })
  return (
    <Dialog
      open
      onClose={onClose}
      title={item.name}
      description={<span className="num">{totalWords(priceAt(item, outletId) ?? '0')}</span>}
      footer={
        <>
          <fieldset className="flex items-center gap-2 sm:mr-auto">
            <legend className="sr-only">Quantity</legend>
            <Button
              size="icon"
              className="size-12 lg:size-12"
              aria-label="One fewer"
              disabled={quantity <= 1}
              onClick={() => setQuantity(quantity - 1)}
            >
              <Minus className="size-4" aria-hidden="true" />
            </Button>
            <output className="num w-8 text-center text-lg font-semibold">{quantity}</output>
            <Button
              size="icon"
              className="size-12 lg:size-12"
              aria-label="One more"
              disabled={quantity >= POS_MAX_QUANTITY}
              onClick={() => setQuantity(quantity + 1)}
            >
              <Plus className="size-4" aria-hidden="true" />
            </Button>
          </fieldset>
          <Button
            variant="primary"
            size="xl"
            onClick={() => {
              setTried(true)
              if (!missing) void onAdd(line)
            }}
          >
            Add · {line ? totalWords(line.lineTotal) : ''}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {item.groups.map((group) => {
          const required = group.rule === 'one_required'
          const short = tried && missing?.id === group.id
          return (
            <fieldset key={group.id} className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-semibold text-text-2">
                {ruleWords(group)}
                {required ? <span className="font-normal"> · required</span> : null}
              </legend>
              <div className="flex flex-wrap gap-2">
                {group.options.map((option) => {
                  const on = choices[group.id]?.includes(option.id) ?? false
                  return (
                    <label
                      key={option.id}
                      className={cn(
                        'relative flex h-12 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-surface px-4 font-medium',
                        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
                        on && 'border-pri bg-pri-soft text-pri-ink',
                      )}
                    >
                      <input
                        type={group.rule === 'any' ? 'checkbox' : 'radio'}
                        name={group.id}
                        checked={on}
                        onChange={() => setChoices(toggleChoice(group, choices, option.id))}
                        onClick={() => {
                          // A radio can't be unticked by tapping it again; an optional one can.
                          if (group.rule === 'one_optional' && on) {
                            setChoices(toggleChoice(group, choices, option.id))
                          }
                        }}
                        className="absolute inset-0 cursor-pointer opacity-0"
                      />
                      {option.name}
                      <span className="num text-sm text-text-2">
                        {optionPriceWords(option.price)}
                      </span>
                    </label>
                  )
                })}
              </div>
              {short ? (
                <p role="alert" className="text-sm text-ro">
                  Pick a {group.name.toLowerCase()} first.
                </p>
              ) : null}
            </fieldset>
          )
        })}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={noteId} className="text-sm font-medium text-text-2">
            Note for the kitchen
          </label>
          <input
            id={noteId}
            value={note}
            maxLength={POS_NOTE_MAX}
            onChange={(event) => setNote(event.target.value)}
            aria-describedby={`${noteId}-hint`}
            className="h-12 rounded-sm border border-input bg-surface px-3 text-base"
          />
          <p id={`${noteId}-hint`} className="text-sm text-text-3">
            Prints in bold on the kitchen ticket. {POS_NOTE_MAX - note.length} characters left.
          </p>
        </div>
      </div>
    </Dialog>
  )
}
