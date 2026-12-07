// Remove a line not sent yet (spec: stage-3-take-orders.md, flow step 7): "Remove Asun? Why?" with
// Wrong item entered, Guest changed mind, or Other with a few words. It's gone from the check and
// kept in the record. Not an exception.
import {
  type PosCheckLine,
  VOID_UNSENT_LABELS,
  VOID_UNSENT_REASONS,
  type VoidUnsentReason,
} from '@vento/shared'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { cn } from '@/lib/cn'
import { lineDetail } from './order-model'

type Props = {
  line: PosCheckLine
  onClose: () => void
  onRemove: (reason: VoidUnsentReason, note?: string) => Promise<void>
}

export function RemoveDialog({ line, onClose, onRemove }: Props) {
  const noteId = useId()
  const [reason, setReason] = useState<VoidUnsentReason>()
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!reason) return setProblem('Pick a reason.')
    if (reason === 'other' && note.trim().length < 3) return setProblem('Say why in a few words.')
    setBusy(true)
    await onRemove(reason, reason === 'other' ? note.trim() : undefined)
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Remove ${line.name}? Why?`}
      description={`${line.quantity} × ${line.name} · ${lineDetail(line)}`}
      footer={
        <>
          <Button size="xl" onClick={onClose}>
            Keep it
          </Button>
          <Button size="xl" variant="primary" loading={busy} onClick={() => void submit()}>
            Remove {line.name}
          </Button>
        </>
      }
    >
      <fieldset className="flex flex-col gap-3">
        <legend className="sr-only">Reason</legend>
        <div className="flex flex-wrap gap-2">
          {VOID_UNSENT_REASONS.map((value) => (
            <label
              key={value}
              className={cn(
                'relative flex h-12 cursor-pointer items-center rounded-full border border-border-strong bg-surface px-4 font-medium',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
                reason === value && 'border-pri bg-pri-soft text-pri-ink',
              )}
            >
              <input
                type="radio"
                name="reason"
                checked={reason === value}
                onChange={() => {
                  setReason(value)
                  setProblem(undefined)
                }}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
              {VOID_UNSENT_LABELS[value]}
            </label>
          ))}
        </div>
        {reason === 'other' ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={noteId} className="text-sm font-medium text-text-2">
              Why
            </label>
            <input
              id={noteId}
              value={note}
              maxLength={200}
              onChange={(event) => {
                setNote(event.target.value)
                setProblem(undefined)
              }}
              className="h-12 rounded-sm border border-input bg-surface px-3 text-base"
            />
          </div>
        ) : null}
        {problem ? (
          <p role="alert" className="text-sm text-ro">
            {problem}
          </p>
        ) : null}
        <p className="text-sm text-text-3">Recorded with your name.</p>
      </fieldset>
    </Dialog>
  )
}
