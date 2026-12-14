// Record payment (spec: stage-5-suppliers-bills, "User flow" 4; plan ⚑ 12): Vento records a payment
// made at the bank, it never moves money. From a bank account of the bill's company or the hotel's
// petty cash, the date, the bank reference and the gross amount (the open amount unless part paid).
// WHT comes from the supplier's category and the rule in force on that date and shows before saving
// ("WHT ₦8,500.00 (2%, supply of goods) · Net paid ₦416,500.00"); it can be lowered with a reason.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type BillDetail, dec, newId, toAmount, WHT_TO_VERIFY, whtLine } from '@vento/shared'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { useGuardedClose } from '@/components/corporate/use-guarded-close'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { amountOf, naira } from './format'

type Problems = Partial<
  Record<'from' | 'paidOn' | 'reference' | 'amount' | 'wht' | 'whtReason', string>
>

export function PaymentSheet({ bill, onClose }: { bill: BillDetail; onClose: () => void }) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const options = useQuery(
    orpc.bills.options.queryOptions({ input: { propertyId: bill.propertyId } }),
  )
  const [from, setFrom] = useState('')
  const [paidOn, setPaidOn] = useState('')
  const [reference, setReference] = useState('')
  const [amount, setAmount] = useState(bill.open)
  const [changingWht, setChangingWht] = useState(false)
  const [wht, setWht] = useState('')
  const [whtReason, setWhtReason] = useState('')
  const [problems, setProblems] = useState<Problems>({})
  const [failure, setFailure] = useState<string>()
  const date = paidOn || options.data?.businessDate || ''
  const gross = amountOf(amount)
  const dirty = Boolean(from || paidOn || reference || amount !== bill.open || changingWht)
  const guard = useGuardedClose(dirty, onClose, 'Discard this payment?')

  const preview = useQuery({
    ...orpc.bills.whtPreview.queryOptions({
      input: { billId: bill.id, paidOn: date, amount: gross ?? '0.00' },
    }),
    enabled: Boolean(date && gross && dec(gross).greaterThan(0)),
    placeholderData: keepPreviousData,
  })
  const typedWht = changingWht ? amountOf(wht) : undefined
  const shownWht = typedWht ?? preview.data?.wht ?? '0.00'
  const net = gross ? toAmount(dec(gross).minus(shownWht)) : '0.00'

  const banks = options.data?.bankAccounts ?? []
  const petty = options.data?.pettyCash
  const fromOptions = [
    ...banks.map((b) => ({ value: `bank:${b.id}`, label: b.label })),
    ...(petty
      ? [{ value: 'petty_cash', label: `Petty cash · ${naira(petty.balance)} in the tin` }]
      : []),
  ]

  const save = useMutation({
    mutationFn: () =>
      api.bills.pay({
        billId: bill.id,
        source: from === 'petty_cash' ? 'petty_cash' : 'bank',
        ...(from.startsWith('bank:') ? { bankAccountId: from.slice(5) } : {}),
        paidOn: date,
        reference,
        amount,
        ...(changingWht ? { wht, whtReason } : {}),
        idempotencyKey: newId(),
      }),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.bills.key() })
      void client.invalidateQueries({ queryKey: orpc.suppliers.key() })
      void client.invalidateQueries({ queryKey: orpc.pettyCash.key() })
      toast.success(
        saved.status === 'paid' ? 'Payment recorded. The bill is paid.' : 'Payment recorded',
      )
      onClose()
    },
    onError: (error) => setFailure(problemMessage(error)),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const found: Problems = {}
    if (!from) found.from = 'Choose where it was paid from'
    if (!date) found.paidOn = 'Enter the payment date'
    if (!reference.trim()) found.reference = 'Enter the bank reference'
    if (!gross || dec(gross).lessThanOrEqualTo(0)) found.amount = 'Enter an amount above ₦0.00'
    else if (dec(gross).greaterThan(bill.open))
      found.amount = `That's more than the ${naira(bill.open)} still to pay`
    if (changingWht) {
      if (!typedWht) found.wht = 'Enter the WHT, ₦0.00 or more'
      else if (preview.data && dec(typedWht).greaterThan(preview.data.wht))
        found.wht = `WHT can't be more than ${naira(preview.data.wht)}`
      if (whtReason.trim().length < 3) found.whtReason = 'Say why the WHT is different'
    }
    setProblems(found)
    setFailure(undefined)
    if (Object.keys(found).length > 0) {
      document.querySelector<HTMLElement>(`#${CSS.escape(formId)} [aria-invalid="true"]`)?.focus()
      return
    }
    save.mutate()
  }

  const footer = guard.bar ?? (
    <>
      <span className="grow" />
      {!online ? <span className="text-sm text-text-3">Changes need a connection.</span> : null}
      <Button onClick={guard.close} disabled={save.isPending}>
        Cancel
      </Button>
      <Button
        type="submit"
        form={formId}
        variant="primary"
        disabled={!online}
        loading={save.isPending}
      >
        Record payment
      </Button>
    </>
  )

  return (
    <Sheet
      open
      onClose={() => (save.isPending ? undefined : guard.close())}
      title={`Record payment · ${bill.supplierInvoiceNumber}`}
      description={`${bill.supplierName} · ${naira(bill.open)} still to pay. Record a payment made at the bank; Vento doesn't send money.`}
      footer={footer}
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-5">
        {failure ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {failure}
          </p>
        ) : null}
        <SelectField
          label="Paid from"
          value={from}
          placeholder={options.isPending ? 'Loading…' : 'Choose the account'}
          error={problems.from}
          options={fromOptions}
          onChange={(event) => setFrom(event.target.value)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Payment date"
            type="date"
            value={date}
            min={bill.billDate}
            error={problems.paidOn}
            onChange={(event) => setPaidOn(event.target.value)}
            className="num max-lg:h-11"
          />
          <Field
            label="Bank reference"
            value={reference}
            maxLength={60}
            autoComplete="off"
            placeholder="e.g. ZEN/TRF/88213"
            error={problems.reference}
            onChange={(event) => setReference(event.target.value)}
            className="num max-lg:h-11"
          />
        </div>
        <Field
          label="Amount (before WHT)"
          value={amount}
          inputMode="decimal"
          prefix="₦"
          autoComplete="off"
          error={problems.amount}
          onChange={(event) => setAmount(event.target.value)}
          className="num max-lg:h-11 sm:max-w-xs"
        />
        <section
          aria-live="polite"
          className="flex flex-col gap-2 rounded-md bg-surface-2 px-4 py-3"
        >
          {preview.data && gross ? (
            <p className="num font-medium">
              {whtLine({
                wht: shownWht,
                rate: preview.data.rate,
                category: preview.data.category,
                net,
              })}
            </p>
          ) : (
            <p className="text-text-2">WHT shows once the amount and date are in.</p>
          )}
          {preview.data?.withoutTin ? (
            <p className="text-sm text-text-2">
              {bill.supplierName} has no TIN on file, so WHT is at the higher rate.
            </p>
          ) : null}
          {preview.data?.toVerify ? <p className="text-sm text-am">{WHT_TO_VERIFY}</p> : null}
          {!changingWht ? (
            <Button
              variant="ghost"
              size="sm"
              className="self-start max-lg:h-11"
              onClick={() => {
                setChangingWht(true)
                setWht(preview.data?.wht ?? '0.00')
              }}
            >
              Change WHT
            </Button>
          ) : null}
        </section>
        {changingWht ? (
          <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
            <Field
              label="WHT deducted"
              value={wht}
              inputMode="decimal"
              prefix="₦"
              autoComplete="off"
              error={problems.wht}
              onChange={(event) => setWht(event.target.value)}
              className="num max-lg:h-11"
            />
            <Field
              label="Why it's different"
              value={whtReason}
              maxLength={200}
              autoComplete="off"
              hint="Recorded with your name."
              error={problems.whtReason}
              onChange={(event) => setWhtReason(event.target.value)}
              className="max-lg:h-11"
            />
          </div>
        ) : null}
      </form>
    </Sheet>
  )
}
