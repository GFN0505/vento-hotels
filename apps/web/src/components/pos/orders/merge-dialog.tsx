// Merge two checks (spec: docs/specs/stage-3-bills-and-payments.md): pick another open check at this
// outlet; its items move here and it closes as merged. A merge is in the audit log.
import { clockOf, type PosCheck, totalWords } from '@vento/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { cn } from '@/lib/cn'
import type { ShownFloor } from './order-model'
import type { PosCommands } from './use-pos'

type Props = {
  floor: ShownFloor
  check: PosCheck
  tableName: string
  commands: PosCommands
  onClose: () => void
  onDone: () => void
}

export function MergeDialog({ floor, check, tableName, commands, onClose, onDone }: Props) {
  const others = floor.checks.filter(
    (row) => row.id !== check.id && row.payments.length === 0 && row.lines.length > 0,
  )
  const [from, setFrom] = useState<PosCheck>()
  const [busy, setBusy] = useState(false)
  const name = (row: PosCheck) => floor.tables.find((table) => table.id === row.tableId)?.name ?? ''
  return (
    <Dialog
      open
      onClose={onClose}
      title="Merge with another check"
      description={`Its items move onto Table ${tableName}'s check.`}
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
              await commands.merge(check, tableName, from)
              onDone()
            }}
          >
            Merge
          </Button>
        </>
      }
    >
      {others.length === 0 ? (
        <p className="text-text-2">There is no other open check at this outlet.</p>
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
                <span className="font-medium">Table {name(row)}</span>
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
