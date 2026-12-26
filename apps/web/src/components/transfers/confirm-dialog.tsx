// Confirm payment on a booking awaiting a transfer (decision 0055): the person checks the hotel's
// bank account itself, types the bank's session reference and ticks that they saw the money. The
// server records it on their own open shift; it needs a connection, nothing is queued.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  confirmTransferInputSchema,
  type HeldTransfer,
  newId,
  TRANSFER_ERROR_CODES,
  TRANSFER_NEVER_SCREENSHOT,
  TRANSFER_SEEN_WORDS,
} from '@vento/shared'
import { AlertTriangle } from 'lucide-react'
import { type FormEvent, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { naira } from '@/components/folio/format'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { useDiscardGuard } from '@/components/ui/discard-guard'
import { Field } from '@/components/ui/field'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { afterRender, focusFirstInvalid } from '@/lib/forms'
import { useOnline } from '@/offline/connection'
import { confirmedToast, confirmTitle, kindWords, seenWords } from './format'

type Problems = { reference?: string; senderName?: string; seenInBank?: string }
const ENDED: readonly string[] = TRANSFER_ERROR_CODES

export function ConfirmTransferDialog({
  row,
  onClose,
}: {
  row: HeldTransfer
  onClose: () => void
}) {
  const online = useOnline()
  const client = useQueryClient()
  const formId = useId()
  const formRef = useRef<HTMLFormElement>(null)
  // One key per opening: a double tap or a retry after a timeout records one payment.
  const key = useRef(newId())
  const [reference, setReference] = useState('')
  const [senderName, setSenderName] = useState('')
  const [seen, setSeen] = useState(false)
  const [problems, setProblems] = useState<Problems>({})
  const [failure, setFailure] = useState<string>()
  const confirm = useMutation(orpc.bookingTransfers.confirm.mutationOptions())
  const guard = useDiscardGuard(
    !confirm.isPending && (reference !== '' || senderName !== '' || seen),
    onClose,
  )
  const refresh = () => client.invalidateQueries({ queryKey: orpc.bookingTransfers.key() })

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (confirm.isPending || !online) return
    const parsed = confirmTransferInputSchema.safeParse({
      holdId: row.holdId,
      idempotencyKey: key.current,
      reference,
      senderName: senderName.trim() || undefined,
      seenInBank: seen,
    })
    if (!parsed.success) {
      const found: Problems = {}
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof Problems
        found[field] ??= issue.message
      }
      setProblems(found)
      afterRender(() => focusFirstInvalid(formRef.current))
      return
    }
    setProblems({})
    setFailure(undefined)
    try {
      await confirm.mutateAsync(parsed.data)
      toast.success(confirmedToast(row.number))
      void refresh()
      // The reservation and its folio say what's paid and whether it's confirmed.
      void client.invalidateQueries({ queryKey: orpc.reservations.key() })
      void client.invalidateQueries({ queryKey: orpc.folios.key() })
      onClose()
    } catch (error) {
      // Released, confirmed or ended meanwhile: nothing to do here any more.
      if (ENDED.includes(errorCode(error) ?? '')) {
        toast.error(problemMessage(error))
        void refresh()
        onClose()
        return
      }
      setFailure(problemMessage(error))
    }
  }

  return (
    <Dialog
      open
      onClose={guard.close}
      title={confirmTitle(row)}
      description={`${row.number} · ${kindWords(row.kind)}`}
      className="max-w-[560px]"
      footer={
        guard.bar ?? (
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            {!online ? (
              <p id={`${formId}-offline`} className="grow text-sm text-text-2">
                Needs a connection
              </p>
            ) : null}
            <Button className="max-lg:h-11" onClick={guard.close}>
              Cancel
            </Button>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              // The exact words are long: on a phone they wrap inside a full-width button.
              className="max-lg:h-11 max-sm:h-auto max-sm:min-h-11 max-sm:w-full max-sm:py-2 max-sm:whitespace-normal"
              loading={confirm.isPending}
              disabled={!online}
              aria-describedby={!online ? `${formId}-offline` : undefined}
            >
              {TRANSFER_SEEN_WORDS}
            </Button>
          </div>
        )
      }
    >
      <form id={formId} ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">In the bank account, look for</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-sm bg-surface-2 px-3 py-2.5 text-sm">
            <dt className="text-text-2">Amount</dt>
            <dd className="num font-semibold">{naira(row.amount)}</dd>
            <dt className="text-text-2">Into</dt>
            <dd className="min-w-0 break-words">{row.account}</dd>
            <dt className="text-text-2">Description</dt>
            <dd className="num font-medium">{row.number}</dd>
          </dl>
        </div>
        <p className="flex items-start gap-2 rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
          <AlertTriangle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
          {TRANSFER_NEVER_SCREENSHOT}
        </p>
        {failure ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {failure}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Session reference"
            name="reference"
            autoComplete="off"
            spellCheck={false}
            maxLength={60}
            hint="From the bank alert or statement"
            value={reference}
            error={problems.reference}
            onChange={(event) => setReference(event.currentTarget.value)}
          />
          <Field
            label="Sender's name (optional)"
            name="senderName"
            autoComplete="off"
            maxLength={80}
            value={senderName}
            error={problems.senderName}
            onChange={(event) => setSenderName(event.currentTarget.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor={`${formId}-seen-box`}
            className="flex min-h-11 cursor-pointer items-start gap-2.5 text-sm lg:min-h-0"
          >
            <Checkbox
              id={`${formId}-seen-box`}
              className="mt-0.5"
              name="seenInBank"
              checked={seen}
              aria-invalid={problems.seenInBank && !seen ? true : undefined}
              aria-describedby={problems.seenInBank && !seen ? `${formId}-seen` : undefined}
              onChange={(event) => setSeen(event.currentTarget.checked)}
            />
            <span>{seenWords(row)}</span>
          </label>
          {problems.seenInBank && !seen ? (
            <p id={`${formId}-seen`} className="text-sm text-ro" aria-live="polite">
              {problems.seenInBank}
            </p>
          ) : null}
        </div>
      </form>
    </Dialog>
  )
}
