// New credit note (Stage 5 brick 3, "User flow" 4): against one stay invoice, an all-in amount up
// to the limit shown (or Whole invoice) and a reason. The preview reverses each charge's net and
// each tax in proportion, all negative. Submit for approval sends it to the chosen approver's inbox
// (finance or the owner, never the drafter); it is numbered only when approved.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type InvoiceRow, newId } from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { cleanAmount, naira } from './format'

export const CREDIT_NOTE_OFFLINE = 'Credit notes need a connection.'

type Props = { invoice: InvoiceRow; accountName: string; onClose: () => void }

export function CreditNoteSheet({ invoice, accountName, onClose }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const key = useRef(newId())
  const [typed, setTyped] = useState('')
  const [reason, setReason] = useState('')
  const [approver, setApprover] = useState('')
  const [tried, setTried] = useState(false)
  // Decision 0041: the owner's credit note is approved at once, with no approver to pick.
  const owner = useMe().role === 'owner'
  const amount = cleanAmount(typed)
  const preview = useQuery({
    ...orpc.cityLedger.creditNotePreview.queryOptions({
      input: { invoiceId: invoice.id, ...(amount ? { amount } : {}) },
    }),
    enabled: online && amount !== null,
    placeholderData: (previous) => previous,
    retry: false,
  })
  const approvers = useQuery({
    ...orpc.cityLedger.creditNoteApprovers.queryOptions({ input: { invoiceId: invoice.id } }),
    enabled: online && !owner,
  })
  const draft = useMutation({
    mutationFn: () =>
      api.cityLedger.draftCreditNote({
        idempotencyKey: key.current,
        invoiceId: invoice.id,
        amount: amount || invoice.creditable,
        reason: reason.trim(),
        ...(owner ? {} : { approverMemberId: approver }),
      }),
    onSuccess: (note) => {
      key.current = newId()
      for (const k of [orpc.corporate.key(), orpc.cityLedger.key(), orpc.approvals.key()])
        void client.invalidateQueries({ queryKey: k })
      const who = approvers.data?.approvers.find((a) => a.memberId === approver)?.name
      toast.success(
        note.status === 'approved'
          ? `Credit note ${note.number ?? naira(note.amount)} issued`
          : `Credit note ${naira(note.amount)} sent to ${who ?? 'the approver'}`,
      )
      onClose()
    },
  })
  const amountProblem = amount === null ? 'Enter an amount like 73,500.00' : undefined
  const reasonProblem = reason.trim().length < 3 ? 'Say why the invoice is credited' : undefined
  const approverProblem = approver || owner ? undefined : 'Pick who approves it'
  const p = preview.data
  function submit() {
    setTried(true)
    if (amountProblem || reasonProblem || approverProblem || !p) return
    draft.mutate()
  }
  const withoutPin = approvers.data?.withoutPin ?? []
  return (
    <Sheet
      open
      size="lg"
      onClose={() => (draft.isPending ? undefined : onClose())}
      title={`New credit note · ${invoice.number}`}
      description={`${accountName} · ${invoice.detail} · up to ${naira(invoice.creditable)}`}
      footer={
        <>
          <span className="grow" />
          {!online ? <span className="text-sm text-text-3">{CREDIT_NOTE_OFFLINE}</span> : null}
          <Button onClick={onClose} disabled={draft.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!online || !p}
            loading={draft.isPending}
            onClick={submit}
          >
            {owner ? 'Issue credit note' : 'Submit for approval'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {draft.isError ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(draft.error)}
          </p>
        ) : null}
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 grow">
            <Field
              label="Amount, all-in"
              inputMode="decimal"
              autoComplete="off"
              placeholder={invoice.creditable}
              hint={`Up to ${naira(invoice.creditable)}. Leave empty for the whole invoice.`}
              value={typed}
              error={tried ? amountProblem : undefined}
              onChange={(event) => setTyped(event.target.value)}
              className="num"
            />
          </div>
          <Button className="max-lg:h-11" onClick={() => setTyped(invoice.creditable)}>
            Whole invoice
          </Button>
        </div>
        <Field
          label="Reason"
          hint="Shown on the credit note and the owner's report."
          value={reason}
          maxLength={200}
          error={tried ? reasonProblem : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <section
          aria-label="Credit note lines"
          aria-live="polite"
          className="flex flex-col gap-1.5"
        >
          <h3 className="text-[11px] leading-4 font-semibold tracking-[0.05em] text-text-3 uppercase">
            Preview
          </h3>
          {preview.isError ? (
            <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
              {problemMessage(preview.error)}
            </p>
          ) : !p ? (
            <span
              role="status"
              aria-label="Working out the lines"
              className="h-28 animate-pulse rounded-sm bg-surface-2"
            />
          ) : (
            <ul className="num flex flex-col divide-y divide-border rounded-sm ring-1 ring-border">
              {p.lines.map((line) => (
                <li key={line.description} className="flex justify-between gap-3 px-3 py-2 text-sm">
                  <span className={line.tax ? 'text-text-2' : undefined}>{line.description}</span>
                  <span>−{naira(line.amount)}</span>
                </li>
              ))}
              <li className="flex justify-between gap-3 px-3 py-2 font-semibold">
                <span>Total</span>
                <span>−{naira(p.amount)}</span>
              </li>
            </ul>
          )}
        </section>
        {owner ? null : (
          <SelectField
            label="Approver"
            placeholder={approvers.isPending ? 'Loading…' : 'Pick who approves it'}
            value={approver}
            error={tried ? approverProblem : undefined}
            hint={
              withoutPin.length
                ? `${withoutPin.join(', ')} can't approve yet: no approval PIN set.`
                : 'Finance or the owner approves in their approvals inbox.'
            }
            options={(approvers.data?.approvers ?? []).map((a) => ({
              value: a.memberId,
              label: `${a.name} · ${a.role}`,
            }))}
            onChange={(event) => setApprover(event.target.value)}
          />
        )}
      </div>
    </Sheet>
  )
}
