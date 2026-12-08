// Split a check (spec: docs/specs/stage-3-bills-and-payments.md): tap the items that go to a new
// check, or split by seat so every seat but the first gets its own. Shared items stay. The new
// checks have their own bill and add up to this one to the kobo.
import { newId, type PosCheck, seatsOf, seatWords, totalWords } from '@vento/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { lineDetail } from './order-model'
import type { PosCommands } from './use-pos'

type Props = {
  check: PosCheck
  tableName: string
  commands: PosCommands
  onClose: () => void
  onDone: () => void
}

export function SplitDialog({ check, tableName, commands, onClose, onDone }: Props) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const seats = seatsOf(check)
  const toggle = (id: string) =>
    setPicked((had) => {
      const next = new Set(had)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const submit = async (parts: { id: string; lineIds: string[] }[]) => {
    setBusy(true)
    await commands.split(check, tableName, parts)
    onDone()
  }
  // Every seat but the first moves out, one new check each.
  const bySeat = () =>
    submit(
      seats.slice(1).map((seat) => ({
        id: newId(),
        lineIds: check.lines.filter((line) => line.seat === seat).map((line) => line.id),
      })),
    )
  const leaves = picked.size === check.lines.length
  return (
    <Dialog
      open
      onClose={onClose}
      title="Split this check"
      description="Pick the items that go to a new check. Shared items stay here."
      footer={
        <>
          <Button size="xl" onClick={onClose}>
            Back
          </Button>
          {seats.length > 1 ? (
            <Button size="xl" loading={busy} onClick={() => void bySeat()}>
              Split by seat
            </Button>
          ) : null}
          <Button
            size="xl"
            variant="primary"
            loading={busy}
            disabled={picked.size === 0 || leaves}
            onClick={() => void submit([{ id: newId(), lineIds: [...picked] }])}
          >
            Move {picked.size || ''} to a new check
          </Button>
        </>
      }
    >
      <ul className="flex flex-col divide-y divide-border">
        {check.lines.map((line) => (
          <li key={line.id}>
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it. */}
            <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
              <Checkbox
                checked={picked.has(line.id)}
                onChange={() => toggle(line.id)}
                aria-label={`Move ${line.name}`}
              />
              <span className="min-w-0 grow">
                <span className="block">
                  {line.quantity} × {line.name}
                </span>
                <span className="block text-sm text-text-3">
                  {line.seat !== null ? seatWords(line.seat) : 'Shared'} · {lineDetail(line)}
                </span>
              </span>
              <span className="num">{totalWords(line.lineTotal)}</span>
            </label>
          </li>
        ))}
      </ul>
      {leaves ? <p className="mt-2 text-sm text-text-2">Leave at least one item here.</p> : null}
    </Dialog>
  )
}
