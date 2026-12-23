// The fields of a bill against a receipt: the goods received note, the supplier's invoice number and
// dates, one amount per receipt line (filled with its received value), input VAT, the totals, the
// "above what was received" line, and the approver when someone else approves it.
import type { FormEvent } from 'react'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { unitsWords } from '../purchase-orders/format'
import { naira, shortDate } from './format'

export type ReceiptForm = {
  receiptId: string
  supplierInvoiceNumber: string
  billDate: string
  dueDate: string
  inputVat: string
  // What the supplier's invoice says per receipt line, as typed.
  amounts: Record<string, string>
}
type Receipt = {
  id: string
  number: string
  value: string
  supplierName?: string
  orderNumber?: string
  businessDate?: string
  lines: { id: string; name: string; quantity: string; purchaseUnit: string; value: string }[]
}
type Approval = {
  approver: string
  onApprover: (memberId: string) => void
  loading: boolean
  approvers: readonly { memberId: string; name: string; role: string }[]
  withoutPin: readonly string[]
  // Who approves it and why (D42).
  line: string
}

type Props = {
  formId: string
  form: ReceiptForm
  onForm: (change: Partial<ReceiptForm>) => void
  hotel: {
    value: string
    options: readonly { value: string; label: string }[]
    onChange: (propertyId: string) => void
  }
  receipts: readonly Receipt[]
  loading: boolean
  locked: boolean
  billDate: string
  dueDate: string
  totals: { subtotal: string; inputVat: string; total: string }
  above: string | undefined
  problems: Record<string, string>
  failure: string | undefined
  // D43: the supplier already has a bill with this invoice number.
  taken?: string | undefined
  approval: Approval | undefined
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

export function ReceiptBillFields(props: Props) {
  const { formId, form, onForm, receipts, problems, approval } = props
  const receipt = receipts.find((r) => r.id === form.receiptId)
  return (
    <form id={formId} onSubmit={props.onSubmit} noValidate className="flex flex-col gap-5">
      {props.failure ? (
        <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
          {props.failure}
        </p>
      ) : null}
      {props.hotel.options.length > 1 ? (
        <SelectField
          label="Hotel"
          value={props.hotel.value}
          disabled={props.locked}
          options={props.hotel.options}
          onChange={(event) => props.hotel.onChange(event.target.value)}
        />
      ) : null}
      <SelectField
        label="Goods received note"
        value={form.receiptId}
        disabled={props.locked}
        placeholder={
          props.loading
            ? 'Loading…'
            : receipts.length
              ? 'Pick what was received'
              : 'Nothing received is waiting for a bill'
        }
        error={problems.receiptId}
        options={receipts.map((r) => ({
          value: r.id,
          label: [r.number, r.supplierName, r.orderNumber, naira(r.value)]
            .filter(Boolean)
            .join(' · '),
        }))}
        onChange={(event) => {
          const picked = receipts.find((r) => r.id === event.target.value)
          onForm({
            receiptId: event.target.value,
            amounts: Object.fromEntries((picked?.lines ?? []).map((l) => [l.id, l.value])),
          })
        }}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Supplier's invoice number"
          value={form.supplierInvoiceNumber}
          maxLength={40}
          autoComplete="off"
          placeholder="e.g. BFF-2211"
          error={problems.supplierInvoiceNumber}
          hint={
            props.taken ? (
              <span className="font-medium text-am" role="status">
                {props.taken}
              </span>
            ) : undefined
          }
          onChange={(event) => onForm({ supplierInvoiceNumber: event.target.value })}
          className="num max-lg:h-11"
        />
        <Field
          label="Bill date"
          type="date"
          value={props.billDate}
          error={problems.billDate}
          onChange={(event) => onForm({ billDate: event.target.value })}
          className="num max-lg:h-11"
        />
        <Field
          label="Due date"
          type="date"
          value={props.dueDate}
          min={props.billDate || undefined}
          error={problems.dueDate}
          onChange={(event) => onForm({ dueDate: event.target.value })}
          className="num max-lg:h-11"
        />
      </div>
      {receipt ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 font-semibold">What the invoice says</legend>
          <p className="text-sm text-text-2">
            {`Filled with what was received at the ordered price${receipt.businessDate ? ` on ${shortDate(receipt.businessDate)}` : ''}. Change any line to the invoice's amount.`}
          </p>
          {receipt.lines.map((line) => (
            <div
              key={line.id}
              className="grid items-start gap-3 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,1fr)_140px]"
            >
              <p className="num">
                <span className="block font-medium">{line.name}</span>
                <span className="block text-sm text-text-2">
                  {`${unitsWords(line.quantity, line.purchaseUnit)} received · ${naira(line.value)}`}
                </span>
              </p>
              <Field
                label={`Billed for ${line.name}`}
                hideLabel
                value={form.amounts[line.id] ?? ''}
                inputMode="decimal"
                prefix="₦"
                autoComplete="off"
                error={problems[line.id]}
                onChange={(event) =>
                  onForm({ amounts: { ...form.amounts, [line.id]: event.target.value } })
                }
                className="num max-lg:h-11"
              />
            </div>
          ))}
        </fieldset>
      ) : null}
      <Field
        label="Input VAT"
        value={form.inputVat}
        inputMode="decimal"
        prefix="₦"
        autoComplete="off"
        hint="Only if the supplier charged VAT on the invoice"
        error={problems.inputVat}
        onChange={(event) => onForm({ inputVat: event.target.value })}
        className="num max-lg:h-11 sm:max-w-xs"
      />
      <dl className="num flex flex-col gap-1 rounded-md bg-surface-2 px-4 py-3">
        {receipt ? (
          <div className="flex justify-between gap-3 text-text-2">
            <dt>Received at the ordered price</dt>
            <dd>{naira(receipt.value)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-3 text-text-2">
          <dt>Lines</dt>
          <dd>{naira(props.totals.subtotal)}</dd>
        </div>
        <div className="flex justify-between gap-3 text-text-2">
          <dt>Input VAT</dt>
          <dd>{naira(props.totals.inputVat)}</dd>
        </div>
        <div className="flex justify-between gap-3 text-md font-semibold">
          <dt>Total</dt>
          <dd>{naira(props.totals.total)}</dd>
        </div>
      </dl>
      {props.above ? (
        <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am" aria-live="polite">
          {/* No approval asked: the owner approves their own (decision 0041). */}
          {approval ? `${props.above}. Someone else approves it.` : `${props.above}.`}
        </p>
      ) : null}
      {approval ? (
        <div className="flex flex-col gap-3">
          {props.above ? null : (
            <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">{approval.line}</p>
          )}
          <SelectField
            label="Approver"
            value={approval.approver}
            placeholder={approval.loading ? 'Loading…' : 'Pick who approves it'}
            error={problems.approver}
            hint={
              approval.withoutPin.length
                ? `${approval.withoutPin.join(', ')} can't approve yet: no approval PIN set.`
                : 'They approve in their approvals inbox with their PIN.'
            }
            options={approval.approvers.map((a) => ({
              value: a.memberId,
              label: `${a.name} · ${a.role}`,
            }))}
            onChange={(event) => approval.onApprover(event.target.value)}
          />
        </div>
      ) : null}
    </form>
  )
}
