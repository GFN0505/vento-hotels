// Bills › New bill › Against a receipt (spec: stage-5-purchase-orders.md, "User flow" 5): pick a
// goods received note not yet billed; its lines come filled at the received value (ordered price),
// which finance changes to what the supplier's invoice says. Above the received value it reads
// "₦… above what was received at the ordered price" and goes to a bill approver, never the enterer.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  aboveReceivedWords,
  type BillDetail,
  billTotals,
  dec,
  defaultDueDate,
  newId,
  toAmount,
  type UnbilledReceipt,
} from '@vento/shared'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { useGuardedClose } from '@/components/corporate/use-guarded-close'
import { useProperty } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'
import { recheckFields } from '@/components/ui/field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { amountOf, approvalLine, naira, withinLimit } from './format'
import { ReceiptBillFields, type ReceiptForm } from './receipt-bill-fields'
import { takenWords, useBillNumberTaken } from './use-bill-number'

type Receipt = Pick<UnbilledReceipt, 'id' | 'number' | 'value'> & {
  lines: { id: string; name: string; quantity: string; purchaseUnit: string; value: string }[]
}

const formOf = (bill: BillDetail | undefined): ReceiptForm => ({
  receiptId: bill?.receipt?.id ?? '',
  supplierInvoiceNumber: bill?.supplierInvoiceNumber ?? '',
  billDate: bill?.billDate ?? '',
  dueDate: bill?.dueDate ?? '',
  inputVat: bill && bill.inputVat !== '0.00' ? bill.inputVat : '',
  amounts: Object.fromEntries((bill?.receipt?.lines ?? []).map((l) => [l.id, l.billed])),
})

export function ReceiptBillSheet({ bill, onClose }: { bill?: BillDetail; onClose: () => void }) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const navigate = useNavigate()
  const { current, properties } = useProperty()
  const [propertyId, setPropertyId] = useState(
    bill?.propertyId ?? current?.id ?? properties[0]?.id ?? '',
  )
  const [initial] = useState(() => formOf(bill))
  const [form, setForm] = useState(initial)
  const [approver, setApprover] = useState('')
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState<string>()
  const guard = useGuardedClose(
    JSON.stringify(form) !== JSON.stringify(initial),
    onClose,
    bill ? 'Discard changes to this draft?' : 'Discard this bill?',
  )
  const options = useQuery(orpc.bills.options.queryOptions({ input: { propertyId } }))
  const unbilled = useQuery({
    ...orpc.bills.receipts.queryOptions({ input: { propertyId } }),
    enabled: !bill,
  })
  const receipts: Receipt[] = bill?.receipt ? [bill.receipt] : (unbilled.data?.items ?? [])
  const receipt = receipts.find((r) => r.id === form.receiptId)
  const lines = receipt?.lines.map((l) => ({
    id: l.id,
    amount: amountOf(form.amounts[l.id] ?? ''),
  }))
  const totals = billTotals(
    (lines ?? []).map((l) => ({ amount: l.amount ?? '0' })),
    amountOf(form.inputVat) ?? '0',
  )
  const above = receipt ? dec(totals.subtotal).minus(receipt.value) : dec('0')
  // null is no limit at all (the owner's default), not "can't approve" (D42).
  const limit = options.data ? options.data.myLimit : '0.00'
  // Nobody approves a bill they entered, above what was received or not; the owner approves their
  // own (D42, decision 0041). Someone else's draft follows what its page allows.
  const owner = useMe().role === 'owner'
  const canApprove =
    withinLimit(limit, totals.total) && (owner || Boolean(bill?.can.approve && !bill.enteredByMe))
  // D43: the supplier already has a bill with this invoice number.
  const picked = unbilled.data?.items.find((r) => r.id === form.receiptId)
  const supplierId = bill?.supplierId ?? picked?.supplierId ?? ''
  const supplierName = bill?.supplierName ?? picked?.supplierName ?? 'This supplier'
  const taken = useBillNumberTaken(supplierId, form.supplierInvoiceNumber, bill?.id)
  const approvers = useQuery({
    ...orpc.bills.approvers.queryOptions({ input: { propertyId, total: totals.total } }),
    enabled: !canApprove && Boolean(receipt) && totals.total !== '0.00',
  })
  const billDate = form.billDate || options.data?.businessDate || ''
  const dueDate = form.dueDate || (billDate ? defaultDueDate(billDate) : '')

  const save = useMutation({
    mutationFn: async (action: 'draft' | 'approve' | 'submit') => {
      const fields = {
        supplierInvoiceNumber: form.supplierInvoiceNumber.trim(),
        billDate,
        dueDate: dueDate || undefined,
        inputVat: amountOf(form.inputVat) ?? undefined,
        lines: (lines ?? []).map((l) => ({ receiptLineId: l.id, amount: l.amount ?? '0' })),
      }
      const saved = bill
        ? await api.bills.updateFromReceipt({ ...fields, billId: bill.id, version: bill.version })
        : await api.bills.createFromReceipt({
            ...fields,
            goodsReceiptId: form.receiptId,
            idempotencyKey: newId(),
          })
      try {
        if (action === 'approve') {
          return {
            bill: await api.bills.approve({ billId: saved.id, version: saved.version }),
            action,
          }
        }
        if (action === 'submit') {
          const sent = await api.bills.submit({
            billId: saved.id,
            approverMemberId: approver,
            idempotencyKey: newId(),
          })
          return { bill: sent, action }
        }
      } catch (error) {
        return { bill: saved, action: 'draft' as const, error: problemMessage(error) }
      }
      return { bill: saved, action }
    },
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: orpc.bills.key() })
      void client.invalidateQueries({ queryKey: orpc.purchaseOrders.key() })
      if ('error' in result && result.error) toast.error(`Saved as a draft. ${result.error}`)
      else if (result.action === 'approve') toast.success('Bill approved and posted')
      else if (result.action === 'submit')
        toast.success(`Sent to ${result.bill.approval?.approverName ?? 'the approver'}`)
      else toast.success('Draft saved')
      onClose()
      void navigate({ to: '/finance/bills/$billId', params: { billId: result.bill.id } })
    },
    onError: (error) => setFailure(problemMessage(error)),
  })

  function submit(action: 'draft' | 'approve' | 'submit') {
    const found: Record<string, string> = {}
    if (!receipt) found.receiptId = 'Pick the goods received note'
    if (!form.supplierInvoiceNumber.trim())
      found.supplierInvoiceNumber = "Enter the supplier's invoice number"
    if (!billDate) found.billDate = 'Enter the bill date'
    for (const l of lines ?? []) if (l.amount === undefined) found[l.id] = 'An amount, 0 or more'
    if (form.inputVat.trim() && amountOf(form.inputVat) === undefined)
      found.inputVat = 'An amount, 0 or more'
    if (action === 'submit' && !approver) found.approver = 'Pick who approves it'
    recheckFields(document.getElementById(formId) as HTMLFormElement | null)
    setProblems(found)
    setFailure(undefined)
    if (Object.keys(found).length > 0) {
      document.querySelector<HTMLElement>(`#${CSS.escape(formId)} [aria-invalid="true"]`)?.focus()
      return
    }
    save.mutate(action)
  }
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    submit(canApprove ? 'approve' : 'submit')
  }

  const footer = guard.bar ?? (
    <>
      <span className="grow" />
      {!online ? <span className="text-sm text-text-3">Changes need a connection.</span> : null}
      <Button onClick={guard.close} disabled={save.isPending}>
        Cancel
      </Button>
      <Button
        disabled={!online || save.isPending}
        loading={save.isPending && save.variables === 'draft'}
        onClick={() => submit('draft')}
      >
        Save draft
      </Button>
      <Button
        type="submit"
        form={formId}
        variant="primary"
        disabled={!online || save.isPending}
        loading={save.isPending && save.variables !== 'draft'}
      >
        {canApprove ? 'Approve' : 'Submit for approval'}
      </Button>
    </>
  )
  return (
    <Sheet
      open
      size="lg"
      onClose={() => (save.isPending ? undefined : guard.close())}
      title={bill ? `Edit ${bill.supplierInvoiceNumber}` : 'New bill against a receipt'}
      description="The supplier's invoice for goods received. It clears goods received not invoiced when approved."
      footer={footer}
    >
      <ReceiptBillFields
        formId={formId}
        form={form}
        onForm={(change) => setForm((f) => ({ ...f, ...change }))}
        hotel={{
          value: propertyId,
          options: properties.map((p) => ({ value: p.id, label: p.name })),
          onChange: (next) => {
            setPropertyId(next)
            // Receipts belong to a hotel: pick one again.
            setForm((f) => ({ ...f, receiptId: '', amounts: {} }))
          },
        }}
        receipts={receipts}
        loading={unbilled.isPending && !bill}
        locked={Boolean(bill)}
        billDate={billDate}
        dueDate={dueDate}
        totals={totals}
        above={above.greaterThan(0) ? aboveReceivedWords(toAmount(above)) : undefined}
        problems={problems}
        failure={failure}
        taken={taken ? takenWords(supplierName, taken.supplierInvoiceNumber) : undefined}
        approval={
          canApprove || !receipt
            ? undefined
            : {
                approver,
                onApprover: setApprover,
                loading: approvers.isPending,
                approvers: approvers.data?.approvers ?? [],
                withoutPin: approvers.data?.withoutPin ?? [],
                line: approvalLine({
                  limit,
                  total: totals.total,
                  owner,
                  own: !bill || bill.enteredByMe,
                }),
              }
        }
        onSubmit={onSubmit}
      />
      <span className="sr-only" aria-live="polite">
        {receipt ? `Received value ${naira(receipt.value)}` : ''}
      </span>
    </Sheet>
  )
}
