// The folio's sensitive dialogs (design #31 and #7's void dialog): Void (a reversal with a reason;
// a correction for an earlier business date; someone else's posting asks a manager), Move to the
// other folio, Refund (within your limit, else a manager approves it here or from the inbox), and
// Confirm transfer received (never by the person who took it; others ask). Every one needs a
// connection.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  dec,
  type FolioLetter,
  formatRateDate,
  MOVE_REASONS,
  NIGERIAN_BANKS,
  newId,
  type PaymentView,
  type PostingView,
  REFUND_REASONS,
  toAmount,
  VOID_REASONS,
} from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApprovalLine, CashApprovalPrompt, useCashApproval } from '@/components/cash/approval-flow'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { clean, naira, paymentLine } from './format'
import { ReasonPills } from './reason-pills'

const useRefresh = () => {
  const client = useQueryClient()
  return () => {
    for (const key of [
      orpc.folios.key(),
      orpc.frontDesk.key(),
      orpc.checkOut.key(),
      orpc.deposits.key(),
    ]) {
      void client.invalidateQueries({ queryKey: key })
    }
  }
}

const reasonOk = (reason: string) => reason.trim().length >= 3

export function VoidDialog({
  posting,
  businessDate,
  timeZone,
  roomNumber,
  onClose,
}: {
  posting: PostingView
  businessDate: string
  timeZone: string
  roomNumber: string | null
  onClose: () => void
}) {
  const refresh = useRefresh()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const key = useRef(newId())
  const isPayment = posting.kind === 'payment' && posting.payment
  const correction =
    posting.actions.void === 'correct' || (posting.businessDate !== businessDate && !isPayment)
  const approval = useCashApproval(`${posting.id}:${reason.trim()}`)
  const voidPosting = useMutation(orpc.postings.void.mutationOptions())
  const voidPayment = useMutation(orpc.payments.void.mutationOptions())
  const pending = voidPosting.isPending || voidPayment.isPending
  const amount = naira(toAmount(dec(posting.gross).abs()))
  const what = isPayment ? 'payment' : posting.description
  const submit = async (approvalId?: string) => {
    if (!reasonOk(reason)) return setProblem('Add a reason.')
    setProblem(undefined)
    try {
      const body = {
        idempotencyKey: key.current,
        reason: reason.trim(),
        ...(approvalId ? { approvalId } : {}),
      }
      if (isPayment && posting.payment) {
        await voidPayment.mutateAsync({ ...body, paymentId: posting.payment.id })
      } else {
        await voidPosting.mutateAsync({ ...body, postingId: posting.id })
      }
      toast.success(
        isPayment ? 'Payment voided' : correction ? 'Charge corrected' : 'Charge voided',
      )
      refresh()
      onClose()
    } catch (error) {
      if (errorCode(error) === 'VOID_NEEDS_APPROVAL') return approval.ask()
      setProblem(problemMessage(error))
    }
  }
  const needsAsk = posting.actions.void === 'ask'
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${correction ? 'Correct' : 'Void'} ${amount} ${what}${roomNumber ? ` on Room ${roomNumber}` : ''}?`}
      description="It stays on the folio struck through, with the reversal, your name and reason."
      className="max-w-[560px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          {needsAsk && !approval.approvedId ? (
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={!reasonOk(reason)}
              onClick={() => (reasonOk(reason) ? approval.ask() : setProblem('Add a reason.'))}
            >
              Ask for approval
            </Button>
          ) : (
            <Button
              variant="danger"
              className="max-lg:h-11"
              loading={pending}
              onClick={() => void submit(approval.approvedId)}
            >
              {isPayment ? 'Void payment' : correction ? 'Correct charge' : 'Void charge'}
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {correction && !isPayment ? (
          <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
            Posted on {formatRateDate(posting.businessDate)}, before last night's audit. This is a
            correction.
          </p>
        ) : null}
        <ReasonPills reasons={VOID_REASONS} value={reason} onChange={setReason} error={problem} />
        {approval.view ? <ApprovalLine view={approval.view} timeZone={timeZone} /> : null}
      </div>
      <CashApprovalPrompt
        approval={approval}
        action={{ kind: 'posting_void', void: { postingId: posting.id, reason: reason.trim() } }}
        timeZone={timeZone}
        approveLabel={correction ? 'Approve correction' : 'Approve void'}
        onApproved={(view) => void submit(view.id)}
      />
    </Dialog>
  )
}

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

export function RefundDialog({
  folioId,
  number,
  credit,
  payments,
  timeZone,
  onClose,
}: {
  folioId: string
  number: string
  credit: string
  payments: PaymentView[]
  timeZone: string
  onClose: () => void
}) {
  const refresh = useRefresh()
  const [amount, setAmount] = useState(toAmount(credit))
  const [method, setMethod] = useState<'cash' | 'bank_transfer'>('cash')
  const [bank, setBank] = useState('')
  const [last4, setLast4] = useState('')
  const [accountName, setAccountName] = useState('')
  const [reference, setReference] = useState('')
  const [original, setOriginal] = useState(payments[0]?.id ?? '')
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<{ field?: string; message: string }>()
  const key = useRef(newId())
  const id = useRef(newId())
  const value = /^\d{1,12}(\.\d{1,2})?$/.test(clean(amount)) ? toAmount(clean(amount)) : '0.00'
  const approval = useCashApproval(`${folioId}:${value}:${method}:${reason.trim()}:${original}`)
  const run = useMutation(orpc.payments.refund.mutationOptions())
  const [overLimit, setOverLimit] = useState<string>()
  const submit = async (approvalId?: string) => {
    if (dec(value).lessThanOrEqualTo(0))
      return setProblem({ field: 'amount', message: 'Enter an amount above ₦0.00.' })
    if (dec(value).greaterThan(credit)) {
      return setProblem({
        field: 'amount',
        message: `You can refund up to the ${naira(credit)} credit.`,
      })
    }
    if (method === 'bank_transfer' && (!/^\d{4}$/.test(last4) || !accountName.trim())) {
      return setProblem({
        field: 'account',
        message: "Enter the guest's account: the last 4 digits and the account name.",
      })
    }
    if (!reasonOk(reason)) return setProblem({ field: 'reason', message: 'Add a reason.' })
    setProblem(undefined)
    try {
      await run.mutateAsync({
        idempotencyKey: key.current,
        id: id.current,
        folioId,
        originalPaymentId: original || null,
        amount: value,
        method,
        reason: reason.trim(),
        ...(method === 'bank_transfer'
          ? {
              guestBank: bank || undefined,
              guestAccountLast4: last4,
              guestAccountName: accountName.trim(),
              reference: reference || undefined,
            }
          : {}),
        ...(approvalId ? { approvalId } : {}),
      })
      toast.success(`${naira(value)} refunded`)
      refresh()
      onClose()
    } catch (error) {
      if (errorCode(error) === 'REFUND_OVER_LIMIT') {
        setOverLimit(problemMessage(error))
        return
      }
      setProblem({ message: problemMessage(error) })
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Refund · ${number}`}
      description={`Credit ${naira(credit)}`}
      className="max-w-[600px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          {overLimit && !approval.approvedId ? (
            <Button variant="primary" className="max-lg:h-11" onClick={approval.ask}>
              Ask for approval · {naira(value)}
            </Button>
          ) : (
            <Button
              variant="primary"
              className="max-lg:h-11"
              loading={run.isPending}
              onClick={() => void submit(approval.approvedId)}
            >
              Refund {naira(value)}
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {problem && !problem.field ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problem.message}
          </p>
        ) : null}
        {overLimit ? (
          <p role="alert" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
            {overLimit}
          </p>
        ) : null}
        <Field
          label="Amount"
          prefix="₦"
          inputMode="decimal"
          value={amount}
          error={problem?.field === 'amount' ? problem.message : undefined}
          onChange={(event) => {
            setAmount(event.target.value)
            setOverLimit(undefined)
          }}
        />
        <Segmented
          label="Method"
          value={method}
          options={[
            { value: 'cash', label: 'Cash from your drawer' },
            { value: 'bank_transfer', label: 'Bank transfer to guest' },
          ]}
          onChange={(next) => {
            setMethod(next)
            setOverLimit(undefined)
          }}
        />
        {method === 'bank_transfer' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField
              label="Guest's bank"
              value={bank}
              placeholder="Choose the bank"
              options={[...NIGERIAN_BANKS]}
              onChange={(event) => setBank(event.target.value)}
            />
            <Field
              label="Account ending"
              inputMode="numeric"
              maxLength={4}
              value={last4}
              error={problem?.field === 'account' ? problem.message : undefined}
              onChange={(event) => setLast4(event.target.value.replace(/\D/g, ''))}
            />
            <Field
              label="Account name"
              value={accountName}
              onChange={(event) => setAccountName(event.target.value)}
            />
            <Field
              label="Transfer reference"
              hint="Once sent"
              autoComplete="off"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
        ) : null}
        {payments.length ? (
          <SelectField
            label="Original payment"
            value={original}
            options={payments.map((p) => ({
              value: p.id,
              label: `${paymentLine(p)} · ${naira(p.amountNgn)}`,
            }))}
            onChange={(event) => setOriginal(event.target.value)}
          />
        ) : null}
        <ReasonPills
          reasons={REFUND_REASONS}
          value={reason}
          onChange={(next) => {
            setReason(next)
            setOverLimit(undefined)
          }}
          error={problem?.field === 'reason' ? problem.message : undefined}
        />
        {approval.view ? <ApprovalLine view={approval.view} timeZone={timeZone} /> : null}
      </div>
      <CashApprovalPrompt
        approval={approval}
        action={{
          kind: 'refund',
          refund: {
            idempotencyKey: key.current,
            folioId,
            originalPaymentId: original || null,
            amount: value,
            method,
            reason: reason.trim(),
          },
        }}
        timeZone={timeZone}
        approveLabel={`Approve and refund ${naira(value)}`}
        onApproved={(view) => void submit(view.id)}
      />
    </Dialog>
  )
}

export function ConfirmTransferDialog({
  payment,
  guestName,
  mode,
  timeZone,
  onClose,
}: {
  payment: {
    paymentId: string
    amount: string
    reference: string | null
    byName: string
    businessDate: string
  }
  guestName: string
  mode: 'confirm' | 'ask'
  timeZone: string
  onClose: () => void
}) {
  const refresh = useRefresh()
  const key = useRef(newId())
  const [problem, setProblem] = useState<string>()
  const approval = useCashApproval(payment.paymentId)
  const confirm = useMutation(orpc.payments.confirmTransfer.mutationOptions())
  const submit = async (approvalId?: string) => {
    try {
      await confirm.mutateAsync({
        idempotencyKey: key.current,
        paymentId: payment.paymentId,
        ...(approvalId ? { approvalId } : {}),
      })
      toast.success('Transfer confirmed')
      refresh()
      onClose()
    } catch (error) {
      setProblem(problemMessage(error))
    }
  }
  const asked = approval.view?.status === 'pending'
  const answered = approval.view && approval.view.status !== 'pending'
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Confirm ${naira(payment.amount)} reached the account?`}
      description={`From ${guestName}${payment.reference ? ` · ref ${payment.reference}` : ''} · ${formatRateDate(payment.businessDate, false)} · taken by ${payment.byName}. Check your bank app or statement first.`}
      className="max-w-[560px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            {asked ? 'Close' : 'Cancel'}
          </Button>
          {mode === 'confirm' ? (
            <Button
              variant="primary"
              className="max-lg:h-11"
              loading={confirm.isPending}
              onClick={() => void submit()}
            >
              Confirm transfer received
            </Button>
          ) : !asked && !answered ? (
            <Button variant="primary" className="max-lg:h-11" onClick={approval.ask}>
              Ask to confirm
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
            {problem}
          </p>
        ) : null}
        {mode === 'ask' ? (
          <p className="text-sm text-text-2">
            A GM, finance or the owner confirms it in their bank app: here with their PIN, or from
            their inbox. Never the person who took it.
          </p>
        ) : null}
        {approval.view ? <ApprovalLine view={approval.view} timeZone={timeZone} /> : null}
      </div>
      <CashApprovalPrompt
        approval={approval}
        action={{ kind: 'transfer_confirmation', transfer: { paymentId: payment.paymentId } }}
        timeZone={timeZone}
        approveLabel="Confirm transfer received"
        onApproved={(view) => void submit(view.id)}
      />
    </Dialog>
  )
}
