// Move to the other folio of the stay (design #31 DlgTransfer): a reversal here, the same line with
// its tax lines there, with a reason.
import { useMutation } from '@tanstack/react-query'
import { type FolioLetter, MOVE_REASONS, newId, type PostingView } from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { naira } from './format'
import { ReasonPills } from './reason-pills'

import { reasonOk, useRefresh } from './use-folio-refresh'

export function MoveDialog({
  postings,
  toLetter,
  toLabel,
  onClose,
}: {
  postings: PostingView[]
  toLetter: FolioLetter
  toLabel: string
  onClose: () => void
}) {
  const refresh = useRefresh()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const key = useRef(newId())
  const move = useMutation(orpc.postings.move.mutationOptions())
  const submit = async () => {
    if (!reasonOk(reason)) return setProblem('Add a reason.')
    try {
      await move.mutateAsync({
        idempotencyKey: key.current,
        postingIds: postings.map((p) => p.id),
        toLetter,
        reason: reason.trim(),
      })
      toast.success(
        `${postings.length} ${postings.length === 1 ? 'charge' : 'charges'} moved to Folio ${toLetter}`,
      )
      refresh()
      onClose()
    } catch (error) {
      setProblem(problemMessage(error))
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Move to ${toLabel}`}
      description="A reversal stays on this folio; the same line, with its tax lines, goes to the other."
      className="max-w-[560px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-11"
            loading={move.isPending}
            onClick={() => void submit()}
          >
            Move {postings.length} {postings.length === 1 ? 'charge' : 'charges'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <ul className="num flex flex-col gap-1 rounded-sm bg-surface-2 p-3 text-sm ring-1 ring-border">
          {postings.map((p) => (
            <li key={p.id} className="flex justify-between gap-3">
              <span className="min-w-0 truncate">{p.description}</span>
              <span>{naira(p.gross)}</span>
            </li>
          ))}
        </ul>
        <ReasonPills
          reasons={MOVE_REASONS}
          value={reason}
          onChange={setReason}
          error={problem}
          other={false}
        />
      </div>
    </Dialog>
  )
}
