// Refund a folio's credit (design #31 DlgRefund): cash from your drawer or a transfer to the guest,
// within your limit for the business date; above it a manager approves (kind refund).
import { useMutation } from '@tanstack/react-query'
import {
  dec,
  NIGERIAN_BANKS,
  newId,
  type PaymentView,
  REFUND_REASONS,
  toAmount,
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

import { reasonOk, useRefresh } from './use-folio-refresh'

export function RefundDialog({
  folioId,
  number,
  credit,
  payments,
  original: picked,
  timeZone,
  onClose,
}: {
  folioId: string
  number: string
  credit: string
  payments: PaymentView[]
  // The payment returned, when Refund was pressed on its row.
  original?: string | undefined
  timeZone: string
  onClose: () => void
}) {
  const refresh = useRefresh()
  // From a payment's row: up to what that payment brought in (the server caps it the same way).
  const tied = payments.find((p) => p.id === picked)
  const [amount, setAmount] = useState(
    toAmount(tied && dec(tied.amountNgn).lessThan(credit) ? tied.amountNgn : credit),
  )
  const [method, setMethod] = useState<'cash' | 'bank_transfer'>('cash')
  const [bank, setBank] = useState('')
  const [last4, setLast4] = useState('')
  const [accountName, setAccountName] = useState('')
  const [reference, setReference] = useState('')
  const [original, setOriginal] = useState(picked ?? payments[0]?.id ?? '')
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
        {(() => {
          // Brick 11b: Paystack's fee the guest paid goes to Paystack, not back to them.
          const fee = payments.find((p) => p.id === original)?.paystack?.guestFee
          return fee && fee !== '0.00' ? (
            <p className="text-sm text-text-2">The {naira(fee)} Paystack fee isn't returned.</p>
          ) : null
        })()}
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
