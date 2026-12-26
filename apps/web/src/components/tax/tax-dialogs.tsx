// The Tax page's dialogs, loaded when opened (spec: "Return states", "Record payment", "Reverse
// payment", "Due dates"): Mark filed (an optional reference, the amount for a month before go-live,
// then the PIN), Unfile (a reason), Record payment (amount, date paid, bank account, receipt number
// and file, then the PIN), Reverse payment (a reason), the lines behind a figure, and Verify a due
// day (its source).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { monthLabel, newId, PIN_LENGTH, type TaxMonthView, type TaxReturnCard } from '@vento/shared'
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { PageNote } from '@/components/shell/page-link'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { PinPad } from '@/components/ui/pin-pad'
import { SelectField } from '@/components/ui/select-field'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { cleanAmount, naira, receiptProblem, shortDate } from './format'
import type { TaxDialog } from './tax-page'

type Props = { view: TaxMonthView; dialog: TaxDialog; onClose: () => void }

export function TaxDialogs({ view, dialog, onClose }: Props) {
  switch (dialog.kind) {
    case 'file':
      return <FileDialog view={view} card={dialog.card} onClose={onClose} />
    case 'unfile':
      return <UnfileDialog card={dialog.card} month={view.month} onClose={onClose} />
    case 'pay':
      return <PayDialog view={view} card={dialog.card} onClose={onClose} />
    case 'reverse':
      return <ReverseDialog card={dialog.card} paymentId={dialog.paymentId} onClose={onClose} />
    case 'lines':
      return <LinesDialog view={view} card={dialog.card} side={dialog.side} onClose={onClose} />
    case 'verify':
      return <VerifyDialog card={dialog.card} onClose={onClose} />
    case 'verifyWht':
      return <VerifyWhtDialog ruleId={dialog.ruleId} words={dialog.words} onClose={onClose} />
  }
}

function useRefresh() {
  const client = useQueryClient()
  return () => {
    void client.invalidateQueries({ queryKey: orpc.tax.key() })
    void client.invalidateQueries({ queryKey: orpc.bank.key() })
  }
}

// The PIN step shared by Mark filed and Record payment: wrong tries count with the lock screen's.
function PinStep({
  label,
  pending,
  onPin,
}: {
  label: string
  pending: boolean
  onPin: (pin: string) => Promise<{ message: string; code: string | undefined } | null>
}) {
  const online = useOnline()
  const [pin, setPin] = useState('')
  const [shake, setShake] = useState(0)
  const [problem, setProblem] = useState<{ message: string; locked: boolean }>()
  const submit = async () => {
    if (pin.length !== PIN_LENGTH || pending || !online) return
    const failed = await onPin(pin)
    if (!failed) return
    setPin('')
    setShake((n) => n + 1)
    setProblem({
      message: failed.message,
      locked: ['PIN_LOCKED', 'PIN_NEEDS_RESET', 'NEEDS_PIN'].includes(failed.code ?? ''),
    })
  }
  return (
    <div className="flex flex-col items-center gap-3 pt-1">
      <p className="text-center text-sm text-text-2">Enter your PIN. Typing digits works too.</p>
      <PinPad
        size="md"
        length={pin.length}
        shake={shake}
        error={Boolean(problem)}
        disabled={!online || pending || Boolean(problem?.locked)}
        keyboard
        onDigit={(digit) => {
          setProblem(undefined)
          setPin((value) => (value.length < PIN_LENGTH ? value + digit : value))
        }}
        onErase={() => setPin((value) => value.slice(0, -1))}
        onEnter={() => void submit()}
      />
      <p role="alert" className="min-h-5 text-center text-sm text-ro">
        {problem?.message ?? ''}
      </p>
      <Button
        variant="primary"
        size="lg"
        className="w-full max-w-[236px]"
        disabled={!online || pin.length !== PIN_LENGTH || Boolean(problem?.locked)}
        loading={pending}
        onClick={() => void submit()}
      >
        {label}
      </Button>
    </div>
  )
}

const failure = (error: unknown) => ({ message: problemMessage(error), code: errorCode(error) })

function FileDialog({
  view,
  card,
  onClose,
}: {
  view: TaxMonthView
  card: TaxReturnCard
  onClose: () => void
}) {
  const refresh = useRefresh()
  const key = useRef(newId())
  const formId = useId()
  const file = useMutation(orpc.tax.file.mutationOptions())
  const preGoLive = card.live.preGoLive
  const [step, setStep] = useState<'details' | 'pin'>('details')
  const [reference, setReference] = useState('')
  const [amountText, setAmountText] = useState(preGoLive ? (card.preGoLiveCap ?? '') : '')
  const [problem, setProblem] = useState<string>()
  const toPay = preGoLive ? (cleanAmount(amountText) ?? '0.00') : card.live.toPay
  const next = (event: FormEvent) => {
    event.preventDefault()
    if (preGoLive && cleanAmount(amountText) === null) {
      return setProblem('Enter the amount from the old system, above ₦0.00.')
    }
    setStep('pin')
  }
  const onPin = async (pin: string) => {
    try {
      await file.mutateAsync({
        idempotencyKey: key.current,
        entityId: view.company.id,
        month: view.month,
        key: card.key,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(preGoLive ? { amount: cleanAmount(amountText) ?? '' } : {}),
        pin,
      })
      toast.success(`${card.label} for ${monthLabel(view.month)} filed`)
      refresh()
      onClose()
      return null
    } catch (error) {
      key.current = newId()
      const code = errorCode(error)
      if (code?.startsWith('PIN') || code === 'NEEDS_PIN') return failure(error)
      setStep('details')
      setProblem(problemMessage(error))
      return null
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Mark filed · ${card.label}`}
      description={`${view.company.name} · ${monthLabel(view.month)} · to pay ${naira(toPay)}. The figures are kept as they are now.`}
      {...(step === 'pin' ? { className: 'max-w-[360px]' } : {})}
      {...(step === 'details'
        ? {
            footer: (
              <>
                <Button onClick={onClose}>Cancel</Button>
                <Button type="submit" form={formId} variant="primary">
                  Next
                </Button>
              </>
            ),
          }
        : {})}
    >
      {step === 'details' ? (
        <form id={formId} onSubmit={next} noValidate className="flex flex-col gap-4">
          {preGoLive ? (
            <Field
              label="Amount to pay (from before go-live)"
              prefix="₦"
              inputMode="decimal"
              autoComplete="off"
              value={amountText}
              error={problem}
              hint={`At most ${naira(card.preGoLiveCap ?? '0.00')}, the opening balance not yet on a return.`}
              onChange={(event) => {
                setAmountText(event.target.value)
                setProblem(undefined)
              }}
            />
          ) : problem ? (
            <p role="alert" className="text-sm text-ro">
              {problem}
            </p>
          ) : null}
          <Field
            label="Filing reference (optional)"
            autoComplete="off"
            maxLength={60}
            value={reference}
            hint="The number on the acknowledgement, if there is one."
            onChange={(event) => setReference(event.target.value)}
          />
        </form>
      ) : (
        <PinStep label="Mark filed" pending={file.isPending} onPin={onPin} />
      )}
    </Dialog>
  )
}

function ReasonDialog({
  title,
  description,
  action,
  pending,
  onSubmit,
  onClose,
}: {
  title: string
  description: string
  action: string
  pending: boolean
  onSubmit: (reason: string) => Promise<string | null>
  onClose: () => void
}) {
  const online = useOnline()
  const formId = useId()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (reason.trim().length < 5) return setProblem('Add a reason.')
    setProblem((await onSubmit(reason.trim())) ?? undefined)
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="danger" disabled={!online} loading={pending}>
            {action}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <Field
          label="Reason"
          autoComplete="off"
          maxLength={200}
          value={reason}
          error={problem}
          onChange={(event) => {
            setReason(event.target.value)
            setProblem(undefined)
          }}
        />
      </form>
    </Dialog>
  )
}

function UnfileDialog({
  card,
  month,
  onClose,
}: {
  card: TaxReturnCard
  month: string
  onClose: () => void
}) {
  const refresh = useRefresh()
  const key = useRef(newId())
  const unfile = useMutation(orpc.tax.unfile.mutationOptions())
  return (
    <ReasonDialog
      title={`Unfile ${card.label}`}
      description={`${monthLabel(month)} goes back to open; the figures show live again.`}
      action="Unfile"
      pending={unfile.isPending}
      onClose={onClose}
      onSubmit={async (reason) => {
        try {
          await unfile.mutateAsync({
            idempotencyKey: key.current,
            returnId: card.filed?.returnId ?? '',
            reason,
          })
          toast.success(`${card.label} unfiled`)
          refresh()
          onClose()
          return null
        } catch (error) {
          key.current = newId()
          return problemMessage(error)
        }
      }}
    />
  )
}

function ReverseDialog({
  card,
  paymentId,
  onClose,
}: {
  card: TaxReturnCard
  paymentId: string
  onClose: () => void
}) {
  const refresh = useRefresh()
  const key = useRef(newId())
  const reverse = useMutation(orpc.tax.reverse.mutationOptions())
  const payment = card.payments.find((p) => p.id === paymentId)
  return (
    <ReasonDialog
      title="Reverse payment"
      description={
        payment
          ? `${naira(payment.amount)} · ${shortDate(payment.paidOn)} · receipt ${payment.receiptNumber}. A reversing journal puts it back on the return.`
          : 'A reversing journal puts it back on the return.'
      }
      action="Reverse payment"
      pending={reverse.isPending}
      onClose={onClose}
      onSubmit={async (reason) => {
        try {
          await reverse.mutateAsync({ idempotencyKey: key.current, paymentId, reason })
          toast.success('Payment reversed')
          refresh()
          onClose()
          return null
        } catch (error) {
          key.current = newId()
          return problemMessage(error)
        }
      }}
    />
  )
}

const readBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

function PayDialog({
  view,
  card,
  onClose,
}: {
  view: TaxMonthView
  card: TaxReturnCard
  onClose: () => void
}) {
  const refresh = useRefresh()
  const key = useRef(newId())
  const formId = useId()
  const pay = useMutation(orpc.tax.pay.mutationOptions())
  const [step, setStep] = useState<'details' | 'pin'>('details')
  const [amountText, setAmountText] = useState(card.left)
  const [paidOn, setPaidOn] = useState(view.company.latestDate)
  const [bank, setBank] = useState(view.banks.length === 1 ? (view.banks[0]?.id ?? '') : '')
  const [receiptNumber, setReceiptNumber] = useState('')
  const [file, setFile] = useState<File>()
  const [problems, setProblems] = useState<
    Partial<Record<'amount' | 'date' | 'bank' | 'receipt' | 'file' | 'form', string>>
  >({})
  const next = (event: FormEvent) => {
    event.preventDefault()
    const found: typeof problems = {}
    if (cleanAmount(amountText) === null)
      found.amount = 'Enter an amount above ₦0.00, up to 2 decimals.'
    if (!paidOn) found.date = 'Enter the date paid.'
    else if (paidOn > view.company.latestDate) {
      found.date = `Use ${shortDate(view.company.latestDate)} or earlier.`
    }
    if (!bank) found.bank = 'Choose the bank account it was paid from.'
    if (!receiptNumber.trim()) found.receipt = 'Enter the receipt number.'
    if (file) {
      const wrong = receiptProblem(file)
      if (wrong) found.file = wrong
    }
    setProblems(found)
    if (Object.keys(found).length === 0) setStep('pin')
  }
  const onPin = async (pin: string) => {
    try {
      const receipt = file
        ? {
            contentType: file.type as 'image/jpeg' | 'image/png' | 'application/pdf',
            data: await readBase64(file),
          }
        : undefined
      const done = await pay.mutateAsync({
        idempotencyKey: key.current,
        returnId: card.filed?.returnId ?? '',
        amount: cleanAmount(amountText) ?? '',
        paidOn,
        bankAccountId: bank,
        receiptNumber: receiptNumber.trim(),
        ...(receipt ? { receipt } : {}),
        pin,
      })
      toast.success(`Payment recorded · ${done.journalNumber}`)
      refresh()
      onClose()
      return null
    } catch (error) {
      key.current = newId()
      const code = errorCode(error)
      if (code?.startsWith('PIN') || code === 'NEEDS_PIN') return failure(error)
      setStep('details')
      setProblems({ form: problemMessage(error) })
      return null
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Record payment · ${card.label}`}
      description={`${monthLabel(view.month)} · ${naira(card.left)} still to pay. It posts Dr ${card.account ?? 'the tax account'}, Cr the bank.`}
      {...(step === 'pin' ? { className: 'max-w-[360px]' } : {})}
      {...(step === 'details'
        ? {
            footer: (
              <>
                <Button onClick={onClose}>Cancel</Button>
                <Button
                  type="submit"
                  form={formId}
                  variant="primary"
                  disabled={view.banks.length === 0}
                >
                  Next
                </Button>
              </>
            ),
          }
        : {})}
    >
      {step === 'details' ? (
        <form id={formId} onSubmit={next} noValidate className="flex flex-col gap-4">
          {problems.form ? (
            <p role="alert" className="text-sm text-ro">
              {problems.form}
            </p>
          ) : null}
          {view.banks.length === 0 ? (
            <p role="alert" className="text-sm text-am">
              <PageNote
                page="payments"
                text="Add a bank account in Settings › Payments first."
                ask="Ask finance to add a bank account first."
                newTab
              />
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Amount"
              prefix="₦"
              inputMode="decimal"
              autoComplete="off"
              value={amountText}
              error={problems.amount}
              onChange={(event) => setAmountText(event.target.value)}
            />
            <Field
              label="Date paid"
              type="date"
              value={paidOn}
              max={view.company.latestDate}
              error={problems.date}
              onChange={(event) => setPaidOn(event.target.value)}
            />
          </div>
          <SelectField
            label="Paid from"
            value={bank}
            placeholder="Choose the bank account"
            error={problems.bank}
            options={view.banks.map((b) => ({ value: b.id, label: b.label }))}
            onChange={(event) => setBank(event.target.value)}
          />
          <Field
            label="Receipt number"
            autoComplete="off"
            maxLength={60}
            value={receiptNumber}
            error={problems.receipt}
            onChange={(event) => setReceiptNumber(event.target.value)}
          />
          <ReceiptPick file={file} problem={problems.file} onFile={setFile} />
        </form>
      ) : (
        <PinStep label="Record payment" pending={pay.isPending} onPin={onPin} />
      )}
    </Dialog>
  )
}

function ReceiptPick({
  file,
  problem,
  onFile,
}: {
  file: File | undefined
  problem: string | undefined
  onFile: (file: File | undefined) => void
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-text-2">Receipt file (optional)</span>
      {file ? (
        <div className="flex items-center gap-3">
          <span className="min-w-0 break-words">{file.name}</span>
          <Button size="sm" className="max-lg:h-11" onClick={() => onFile(undefined)}>
            Remove file
          </Button>
        </div>
      ) : (
        <label className="inline-flex h-11 cursor-pointer items-center self-start rounded-sm border border-border-strong bg-surface px-3 font-medium hover:bg-surface-2 lg:h-9">
          Add receipt
          <input
            type="file"
            accept="image/jpeg,image/png,application/pdf"
            className="sr-only"
            onChange={(event) => onFile(event.target.files?.[0])}
          />
        </label>
      )}
      {problem ? (
        <p className="text-sm text-ro">{problem}</p>
      ) : (
        <p className="text-sm text-text-3">A photo or PDF, under 5 MB. Kept private.</p>
      )}
    </div>
  )
}

function LinesDialog({
  view,
  card,
  side,
  onClose,
}: {
  view: TaxMonthView
  card: TaxReturnCard
  side: 'output' | 'input'
  onClose: () => void
}) {
  const lines = useQuery(
    orpc.tax.lines.queryOptions({
      input: { entityId: view.company.id, month: view.month, key: card.key, side },
    }),
  )
  let body: ReactNode
  if (lines.isPending) body = <p className="text-text-2">Loading the lines…</p>
  else if (!lines.data) body = <p className="text-ro">{problemMessage(lines.error)}</p>
  else if (lines.data.items.length === 0) {
    body = <p className="text-text-2">Nothing posted in {monthLabel(view.month)}.</p>
  } else {
    body = (
      <ul className="-mx-1 divide-y divide-border">
        {lines.data.items.map((line) => (
          <li
            key={`${line.journalId}-${line.hotelName ?? ''}`}
            className="flex flex-wrap items-start justify-between gap-2 px-1 py-2.5"
          >
            <span className="flex min-w-0 grow basis-52 flex-col">
              <span className="font-medium break-words">{line.words}</span>
              <span className="num text-sm text-text-3">
                {shortDate(line.date)} · {line.source} · {line.journalNumber}
                {line.hotelName ? ` · ${line.hotelName}` : ''}
              </span>
            </span>
            <span className="num font-medium">{naira(line.amount)}</span>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={lines.data?.label ?? card.label}
      description={`${view.company.name} · ${monthLabel(view.month)}${lines.data ? ` · total ${naira(lines.data.total)}` : ''}`}
    >
      {body}
    </Dialog>
  )
}

function VerifyDialog({ card, onClose }: { card: TaxReturnCard; onClose: () => void }) {
  const online = useOnline()
  const refresh = useRefresh()
  const formId = useId()
  const verify = useMutation(orpc.tax.verifyDue.mutationOptions())
  const [source, setSource] = useState('')
  const [problem, setProblem] = useState<string>()
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (source.trim().length < 3) return setProblem('Name the act, law or notice, and the section.')
    try {
      await verify.mutateAsync({ ruleId: card.due?.ruleId ?? '', source: source.trim() })
      toast.success('Due day verified')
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
      title={`Verify the due day · ${card.label}`}
      description={`${card.due?.words ?? ''}. Check it against the law or the authority's notice before you verify.`}
      footer={
        <>
          <Button onClick={onClose} disabled={verify.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={!online}
            loading={verify.isPending}
          >
            Verify
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <Field
          label="Source"
          autoComplete="off"
          maxLength={300}
          value={source}
          error={problem}
          hint="For example: Nigeria Tax Administration Act 2025, section …"
          onChange={(event) => {
            setSource(event.target.value)
            setProblem(undefined)
          }}
        />
      </form>
    </Dialog>
  )
}

// Verify a WHT rule the month's payments used (its rate is unchanged; a wrong rate is a new rule).
function VerifyWhtDialog({
  ruleId,
  words,
  onClose,
}: {
  ruleId: string
  words: string
  onClose: () => void
}) {
  const online = useOnline()
  const refresh = useRefresh()
  const formId = useId()
  const verify = useMutation(orpc.tax.verifyWht.mutationOptions())
  const [source, setSource] = useState('')
  const [problem, setProblem] = useState<string>()
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (source.trim().length < 3) {
      return setProblem('Name the act, regulation or notice, and the section.')
    }
    try {
      await verify.mutateAsync({ ruleId, source: source.trim() })
      toast.success('WHT rule verified')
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
      title="Verify the WHT rule"
      description={`${words.replace(/^Verify the WHT rule/, 'WHT rule').replace(/ first\.$/, '')}. Check the rate against the law before you verify.`}
      footer={
        <>
          <Button onClick={onClose} disabled={verify.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={!online}
            loading={verify.isPending}
          >
            Verify
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <Field
          label="Source"
          autoComplete="off"
          maxLength={300}
          value={source}
          error={problem}
          hint="For example: Deduction of Tax at Source (Withholding) Regulations 2024, …"
          onChange={(event) => {
            setSource(event.target.value)
            setProblem(undefined)
          }}
        />
      </form>
    </Dialog>
  )
}
