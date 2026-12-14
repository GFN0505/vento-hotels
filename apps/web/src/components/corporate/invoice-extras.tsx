// Under an invoice (Stage 5 brick 3): its WHT, "WHT ₦75,000.00 · Awaited" with Add certificate, and
// its credit notes, "Credit note KHL-CN-000001 · against KHL-000120 · Rate correction", with the PDF
// once approved and Withdraw while waiting. An approved note with money left over (more than was open
// on its invoice) shows "₦… unallocated" with Allocate; Change allocation once it is placed.
// Certificates are audited and post nothing.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CREDIT_NOTE_STATUS_LABELS, type InvoiceRow, newId, type WhtView } from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { printPdf } from '@/components/front-desk/print-card'
import { Button } from '@/components/ui/button'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { AllocateSheet } from './allocate-sheet'
import { creditNoteWords, naira, whtWords } from './format'
import { PRINT_OFFLINE } from './print'

type Props = { invoice: InvoiceRow; online: boolean }

export function InvoiceExtras({ invoice, online }: Props) {
  const client = useQueryClient()
  const [adding, setAdding] = useState<WhtView>()
  const [allocating, setAllocating] = useState<string>()
  const refresh = () => {
    for (const k of [orpc.corporate.key(), orpc.cityLedger.key(), orpc.approvals.key()])
      void client.invalidateQueries({ queryKey: k })
  }
  const pdf = useMutation({
    mutationFn: (creditNoteId: string) => api.documents.creditNoteLink({ creditNoteId }),
    onSuccess: (link) => printPdf(link.url),
    onError: (error) => toast.error(problemMessage(error)),
  })
  const withdraw = useMutation({
    mutationFn: (creditNoteId: string) => api.cityLedger.withdrawCreditNote({ creditNoteId }),
    onSuccess: () => {
      toast('Credit note withdrawn')
      refresh()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  if (!invoice.wht.length && !invoice.creditNotes.length) return null
  const small = 'h-7 px-2 text-sm max-lg:h-11'
  return (
    <span className="mt-1 flex flex-col gap-1">
      {invoice.wht.map((wht) => (
        <span key={wht.id} className="num flex flex-wrap items-center gap-x-2 text-sm text-text-2">
          {whtWords(wht)}
          {wht.canAddCertificate && wht.certificateNumber === null ? (
            <Button
              size="sm"
              variant="ghost"
              className={small}
              disabled={!online}
              onClick={() => setAdding(wht)}
            >
              Add certificate
            </Button>
          ) : null}
        </span>
      ))}
      {invoice.creditNotes.map((note) => (
        <span key={note.id} className="num flex flex-wrap items-center gap-x-2 text-sm text-text-2">
          <span className={note.status === 'approved' ? undefined : 'text-text-3'}>
            {creditNoteWords(note, invoice.number)} · −{naira(note.amount)}
            {note.status === 'approved' ? '' : ` · ${CREDIT_NOTE_STATUS_LABELS[note.status]}`}
            {note.status === 'approved' && note.unallocated !== '0.00'
              ? ` · ${naira(note.unallocated)} unallocated`
              : ''}
          </span>
          {note.canAllocate ? (
            <Button
              size="sm"
              variant="ghost"
              className={small}
              disabled={!online}
              aria-label={`${note.unallocated !== '0.00' ? 'Allocate' : 'Change allocation'} · credit note ${note.number ?? ''}`}
              onClick={() => setAllocating(note.id)}
            >
              {note.unallocated !== '0.00' ? 'Allocate' : 'Change allocation'}
            </Button>
          ) : null}
          {note.canPrint ? (
            <Button
              size="sm"
              variant="ghost"
              className={small}
              disabled={!online}
              title={online ? undefined : PRINT_OFFLINE}
              loading={pdf.isPending && pdf.variables === note.id}
              onClick={() => pdf.mutate(note.id)}
            >
              PDF
            </Button>
          ) : null}
          {note.canWithdraw ? (
            <Button
              size="sm"
              variant="ghost"
              className={small}
              disabled={!online}
              loading={withdraw.isPending && withdraw.variables === note.id}
              onClick={() => withdraw.mutate(note.id)}
            >
              Withdraw
            </Button>
          ) : null}
        </span>
      ))}
      {allocating ? (
        <AllocateSheet
          source={{ creditNoteId: allocating }}
          onClose={() => setAllocating(undefined)}
        />
      ) : null}
      {adding ? (
        <AddCertificate
          wht={adding}
          invoiceNumber={invoice.number}
          onDone={refresh}
          onClose={() => setAdding(undefined)}
        />
      ) : null}
    </span>
  )
}

function AddCertificate({
  wht,
  invoiceNumber,
  onDone,
  onClose,
}: {
  wht: WhtView
  invoiceNumber: string
  onDone: () => void
  onClose: () => void
}) {
  const key = useRef(newId())
  const [problem, setProblem] = useState<string>()
  const add = useMutation({
    mutationFn: (certificateNumber: string) =>
      api.cityLedger.addCertificate({
        idempotencyKey: key.current,
        whtId: wht.id,
        certificateNumber,
      }),
  })
  return (
    <ReasonDialog
      open
      title={`Add certificate · WHT ${naira(wht.amount)} on ${invoiceNumber}`}
      description="The certificate number from the company's WHT credit note. It can be added once."
      label="Certificate number"
      hint="As printed on the certificate. Recorded with your name."
      confirmLabel="Add certificate"
      maxLength={60}
      pending={add.isPending}
      error={problem}
      onClose={onClose}
      onConfirm={async (number) => {
        if (!number.trim()) return setProblem('Enter the certificate number')
        try {
          await add.mutateAsync(number.trim())
          toast.success('Certificate added')
          onDone()
          onClose()
        } catch (error) {
          setProblem(problemMessage(error))
        }
      }}
    />
  )
}
