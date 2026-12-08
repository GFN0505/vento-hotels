// Merge two checks (spec: docs/specs/stage-3-bills-and-payments.md): pick another open check at this
// outlet; its items move here and it closes as merged. A merge is in the audit log.
import { clockOf, type PosCheck, placeWords, totalWords } from '@vento/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { cn } from '@/lib/cn'
import type { ShownFloor } from './order-model'
import type { PosCommands } from './use-pos'

type Props = {
  floor: ShownFloor
  check: PosCheck
  place: string
  commands: PosCommands
  onClose: () => void
  onDone: () => void
}

export function MergeDialog({ floor, check, place, commands, onClose, onDone }: Props) {
  // Room service (brick 6b) merges only orders for the same stay.
  const others = floor.checks.filter(
    (row) =>
      row.id !== check.id &&
      row.payments.length === 0 &&
      row.lines.length > 0 &&
      row.room?.stayId === check.room?.stayId,
  )
  const [from, setFrom] = useState<PosCheck>()
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open
      onClose={onClose}
      title="Merge with another check"
      description={`Its items move onto ${place}'s check.`}
      footer={
        <>
          <Button size="xl" onClick={onClose}>
            Back
          </Button>
          <Button
            size="xl"
            variant="primary"
            loading={busy}
            disabled={!from}
            onClick={async () => {
              if (!from) return
              setBusy(true)
              await commands.merge(check, place, from)
              onDone()
            }}
          >
            Merge
          </Button>
        </>
      }
    >
      {others.length === 0 ? (
        <p className="text-text-2">
          {check.room
            ? `There is no other open order for room ${check.room.number}.`
            : 'There is no other open check at this outlet.'}
        </p>
      ) : (
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">Check to merge in</legend>
          {others.map((row) => (
            <label
              key={row.id}
              className={cn(
                'relative flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-sm border border-border-strong bg-surface px-3 py-2',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
                from?.id === row.id && 'border-pri bg-pri-soft',
              )}
            >
              <input
                type="radio"
                name="merge-from"
                className="absolute inset-0 cursor-pointer opacity-0"
                checked={from?.id === row.id}
                onChange={() => setFrom(row)}
              />
              <span className="flex flex-col">
                <span className="font-medium">{placeWords(row, floor.tables)}</span>
                <span className="num text-sm text-text-2">
                  {row.number ? `Check ${row.number}` : 'New'} · {row.serverName.split(' ')[0]} ·{' '}
                  {clockOf(row.openedAt)}
                </span>
              </span>
              <span className="num">{totalWords(row.total)}</span>
            </label>
          ))}
        </fieldset>
      )}
    </Dialog>
  )
}
