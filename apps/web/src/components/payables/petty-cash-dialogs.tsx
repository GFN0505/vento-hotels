// Petty cash's forms (spec: stage-5-suppliers-bills, "Petty cash"): Set up (finance: cash account and
// float), New expense (date, amount, account, department, note, optional supplier, receipt photo,
// refused below ₦0.00 by the API), Top up (from a company bank account) and Count cash, typed blind:
// the expected balance shows only after the count is saved ("Counted ₦… · Expected ₦… · Short ₦…").
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type CountResult,
  countWords,
  LEDGER_DEPARTMENT_LABELS,
  LEDGER_DEPARTMENTS,
  newId,
  type PettyCash,
} from '@vento/shared'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { toast } from 'sonner'
import {
  type FaultPhoto,
  FaultPhotoProblem,
  prepareFaultPhoto,
} from '@/components/maintenance/fault-photo'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Combobox } from '@/components/ui/combobox'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { amountOf, naira } from './format'

type Dialogs = 'expense' | 'top_up' | 'count'

type Props = {
  dialog: Dialogs
  propertyId: string
  pettyCash: PettyCash
  onClose: () => void
}

export function PettyDialogs({ dialog, propertyId, pettyCash, onClose }: Props) {
  if (dialog === 'expense') return <ExpenseDialog propertyId={propertyId} onClose={onClose} />
  if (dialog === 'top_up')
    return <TopUpDialog propertyId={propertyId} pettyCash={pettyCash} onClose={onClose} />
  return <CountDialog propertyId={propertyId} onClose={onClose} />
}

function useOptions(propertyId: string) {
  return useQuery(orpc.bills.options.queryOptions({ input: { propertyId } }))
}

function useRefresh() {
  const client = useQueryClient()
  return () => {
    void client.invalidateQueries({ queryKey: orpc.pettyCash.key() })
    void client.invalidateQueries({ queryKey: orpc.bills.key() })
  }
}

function FormDialog({
  title,
  description,
  submitLabel,
  pending,
  failure,
  onSubmit,
  onClose,
  children,
}: {
  title: string
  description?: ReactNode
  submitLabel: string
  pending: boolean
  failure: string | undefined
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}) {
  const formId = useId()
  const online = useOnline()
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onSubmit()
  }
  return (
    <Dialog
      open
      onClose={() => (pending ? undefined : onClose())}
      title={title}
      description={description}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={!online}
            loading={pending}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {failure ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {failure}
          </p>
        ) : null}
        {children}
      </form>
    </Dialog>
  )
}

function ExpenseDialog({ propertyId, onClose }: { propertyId: string; onClose: () => void }) {
  const options = useOptions(propertyId)
  const suppliers = useQuery(
    orpc.suppliers.list.queryOptions({ input: { segment: 'active', page: 1, pageSize: 100 } }),
  )
  const refresh = useRefresh()
  const [date, setDate] = useState('')
  const [amount, setAmount] = useState('')
  const [accountId, setAccountId] = useState('')
  const [department, setDepartment] = useState('')
  const [note, setNote] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [photo, setPhoto] = useState<FaultPhoto>()
  const [photoProblem, setPhotoProblem] = useState<string>()
  const [problems, setProblems] = useState<Record<string, string>>({})
  const when = date || options.data?.businessDate || ''
  const save = useMutation({
    mutationFn: () =>
      api.pettyCash.expense({
        propertyId,
        date: when,
        amount,
        accountId,
        department: (department || null) as never,
        note,
        ...(supplierId ? { supplierId } : {}),
        ...(photo ? { receipt: { contentType: 'image/jpeg' as const, data: photo.base64 } } : {}),
        idempotencyKey: newId(),
      }),
    onSuccess: (saved) => {
      refresh()
      toast.success(
        `Expense recorded. ${naira(saved.pettyCash?.balance ?? '0.00')} left in the tin.`,
      )
      onClose()
    },
  })
  const choose = async (file: File | undefined) => {
    if (!file) return
    setPhotoProblem(undefined)
    try {
      setPhoto(await prepareFaultPhoto(file))
    } catch (error) {
      setPhotoProblem(
        error instanceof FaultPhotoProblem ? error.message : "That photo didn't work. Try again.",
      )
    }
  }
  const submit = () => {
    const found: Record<string, string> = {}
    const typed = amountOf(amount)
    if (!typed || typed === '0.00') found.amount = 'Enter an amount above ₦0.00'
    if (!accountId) found.accountId = 'Pick the account'
    if (note.trim().length < 2) found.note = 'Say what it was for'
    if (!when) found.date = 'Enter the date'
    setProblems(found)
    if (Object.keys(found).length === 0) save.mutate()
  }
  const accounts = (options.data?.accounts ?? [])
    .filter((a) => a.type === 'expense')
    .map((a) => ({ value: a.id, label: a.label }))
  return (
    <FormDialog
      title="New expense"
      description="Paid from petty cash. Keep the receipt."
      submitLabel="Record expense"
      pending={save.isPending}
      failure={save.error ? problemMessage(save.error) : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Amount"
          value={amount}
          inputMode="decimal"
          prefix="₦"
          autoComplete="off"
          error={problems.amount}
          onChange={(event) => setAmount(event.target.value)}
          className="num max-lg:h-11"
          data-autofocus
        />
        <Field
          label="Date"
          type="date"
          value={when}
          error={problems.date}
          onChange={(event) => setDate(event.target.value)}
          className="num max-lg:h-11"
        />
      </div>
      <Field
        label="What it was for"
        value={note}
        maxLength={200}
        autoComplete="off"
        placeholder="e.g. Plumber for the leak in room 204"
        error={problems.note}
        onChange={(event) => setNote(event.target.value)}
        className="max-lg:h-11"
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Combobox
          label="Account"
          value={accountId}
          options={accounts}
          placeholder={options.isPending ? 'Loading…' : 'e.g. Repairs'}
          error={problems.accountId}
          onChange={(id) => {
            setAccountId(id)
            const suggested = options.data?.accounts.find((a) => a.id === id)?.department
            if (!department && suggested) setDepartment(suggested)
          }}
        />
        <SelectField
          label="Department"
          value={department}
          placeholder="None"
          options={LEDGER_DEPARTMENTS.map((d) => ({
            value: d,
            label: LEDGER_DEPARTMENT_LABELS[d],
          }))}
          onChange={(event) => setDepartment(event.target.value)}
        />
      </div>
      <Combobox
        label="Supplier (optional)"
        value={supplierId}
        options={(suppliers.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))}
        placeholder="Only if it's a supplier you know"
        onChange={setSupplierId}
      />
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-text-2">Receipt photo (optional)</span>
        {photo ? (
          <div className="flex items-center gap-3">
            <img
              src={photo.preview}
              alt="The receipt"
              className="size-12 rounded-sm object-cover"
            />
            <Button
              size="sm"
              className="max-lg:h-11"
              onClick={() => {
                URL.revokeObjectURL(photo.preview)
                setPhoto(undefined)
              }}
            >
              Remove photo
            </Button>
          </div>
        ) : (
          <label className="inline-flex h-11 cursor-pointer items-center self-start rounded-sm border border-border-strong bg-surface px-3 font-medium hover:bg-surface-2 lg:h-9">
            Add photo
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(event) => void choose(event.target.files?.[0])}
            />
          </label>
        )}
        {photoProblem ? <p className="text-sm text-ro">{photoProblem}</p> : null}
      </div>
    </FormDialog>
  )
}

function TopUpDialog({
  propertyId,
  pettyCash,
  onClose,
}: {
  propertyId: string
  pettyCash: PettyCash
  onClose: () => void
}) {
  const options = useOptions(propertyId)
  const refresh = useRefresh()
  const [bankAccountId, setBank] = useState('')
  const [amount, setAmount] = useState(pettyCash.toFloat === '0.00' ? '' : pettyCash.toFloat)
  const [date, setDate] = useState('')
  const [reference, setReference] = useState('')
  const [problems, setProblems] = useState<Record<string, string>>({})
  const when = date || options.data?.businessDate || ''
  const save = useMutation({
    mutationFn: () =>
      api.pettyCash.topUp({
        propertyId,
        bankAccountId,
        amount,
        date: when,
        reference,
        idempotencyKey: newId(),
      }),
    onSuccess: (saved) => {
      refresh()
      toast.success(`Topped up. ${naira(saved.pettyCash?.balance ?? '0.00')} in the tin.`)
      onClose()
    },
  })
  const submit = () => {
    const found: Record<string, string> = {}
    if (!bankAccountId) found.bank = 'Choose the bank account'
    const typed = amountOf(amount)
    if (!typed || typed === '0.00') found.amount = 'Enter an amount above ₦0.00'
    if (!reference.trim()) found.reference = 'Enter the bank reference'
    if (!when) found.date = 'Enter the date'
    setProblems(found)
    if (Object.keys(found).length === 0) save.mutate()
  }
  return (
    <FormDialog
      title="Top up petty cash"
      description={`Cash drawn from the bank for the tin. The float is ${naira(pettyCash.float)}.`}
      submitLabel="Top up"
      pending={save.isPending}
      failure={save.error ? problemMessage(save.error) : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      <SelectField
        label="From"
        value={bankAccountId}
        placeholder={options.isPending ? 'Loading…' : 'Choose the bank account'}
        error={problems.bank}
        options={(options.data?.bankAccounts ?? []).map((b) => ({ value: b.id, label: b.label }))}
        onChange={(event) => setBank(event.target.value)}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Amount"
          value={amount}
          inputMode="decimal"
          prefix="₦"
          autoComplete="off"
          error={problems.amount}
          onChange={(event) => setAmount(event.target.value)}
          className="num max-lg:h-11"
        />
        <Field
          label="Date"
          type="date"
          value={when}
          error={problems.date}
          onChange={(event) => setDate(event.target.value)}
          className="num max-lg:h-11"
        />
      </div>
      <Field
        label="Bank reference"
        value={reference}
        maxLength={60}
        autoComplete="off"
        error={problems.reference}
        onChange={(event) => setReference(event.target.value)}
        className="num max-lg:h-11"
      />
    </FormDialog>
  )
}

function CountDialog({ propertyId, onClose }: { propertyId: string; onClose: () => void }) {
  const refresh = useRefresh()
  const [counted, setCounted] = useState('')
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string>()
  const [result, setResult] = useState<CountResult>()
  const save = useMutation({
    mutationFn: () =>
      api.pettyCash.count({
        propertyId,
        counted,
        ...(note.trim() ? { note } : {}),
        idempotencyKey: newId(),
      }),
    onSuccess: (saved) => {
      refresh()
      setResult(saved)
    },
  })
  if (result) {
    const short = result.difference.startsWith('-')
    return (
      <Dialog
        open
        onClose={onClose}
        title="Count saved"
        footer={
          <Button variant="primary" onClick={onClose} data-autofocus>
            Done
          </Button>
        }
      >
        <p
          role="status"
          className={
            result.difference === '0.00'
              ? 'num rounded-sm bg-em-bg px-3 py-2 text-em'
              : 'num rounded-sm bg-am-bg px-3 py-2 text-am'
          }
        >
          {countWords(result)}
        </p>
        {result.difference !== '0.00' ? (
          <p className="mt-3 text-sm text-text-2">
            The {short ? 'shortage' : 'extra'} is posted to cash over and short and shows on the
            owner's daily report.
          </p>
        ) : null}
      </Dialog>
    )
  }
  return (
    <FormDialog
      title="Count cash"
      description="Count what's in the tin and type it. You'll see what was expected after saving."
      submitLabel="Save count"
      pending={save.isPending}
      failure={save.error ? problemMessage(save.error) : undefined}
      onSubmit={() => {
        const typed = amountOf(counted)
        const found = typed === undefined ? 'Enter what you counted, ₦0.00 or more' : undefined
        setProblem(found)
        if (!found) save.mutate()
      }}
      onClose={onClose}
    >
      <Field
        label="Counted"
        value={counted}
        inputMode="decimal"
        prefix="₦"
        autoComplete="off"
        error={problem}
        onChange={(event) => setCounted(event.target.value)}
        className="num max-lg:h-11"
        data-autofocus
      />
      <Field
        label="Note (optional)"
        value={note}
        maxLength={200}
        autoComplete="off"
        onChange={(event) => setNote(event.target.value)}
        className="max-lg:h-11"
      />
    </FormDialog>
  )
}

export function SetUpPettyCash({ propertyId }: { propertyId: string }) {
  const options = useOptions(propertyId)
  const refresh = useRefresh()
  const online = useOnline()
  const [accountId, setAccountId] = useState('')
  const [float, setFloat] = useState('')
  const [problems, setProblems] = useState<Record<string, string>>({})
  const save = useMutation({
    mutationFn: () => api.pettyCash.setUp({ propertyId, accountId, float }),
    onSuccess: () => {
      refresh()
      toast.success('Petty cash set up. Top it up from the bank to start.')
    },
  })
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const found: Record<string, string> = {}
    if (!accountId) found.accountId = 'Pick the cash account'
    const typed = amountOf(float)
    if (!typed || typed === '0.00') found.float = 'Enter the float, above ₦0.00'
    setProblems(found)
    if (Object.keys(found).length === 0) save.mutate()
  }
  const assets = (options.data?.accounts ?? [])
    .filter((a) => a.type === 'asset')
    .map((a) => ({ value: a.id, label: a.label }))
  return (
    <Card className="flex max-w-xl flex-col gap-4 p-5">
      <div>
        <h2 className="font-semibold">Set up petty cash for this hotel</h2>
        <p className="text-text-2">
          Pick the cash account it's kept in and the float the tin is topped up to.
        </p>
      </div>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        {save.error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(save.error)}
          </p>
        ) : null}
        <Combobox
          label="Cash account"
          value={accountId}
          options={assets}
          placeholder={options.isPending ? 'Loading…' : 'e.g. 1020 Petty cash'}
          error={problems.accountId}
          onChange={setAccountId}
        />
        <Field
          label="Float"
          value={float}
          inputMode="decimal"
          prefix="₦"
          autoComplete="off"
          error={problems.float}
          onChange={(event) => setFloat(event.target.value)}
          className="num max-lg:h-11 sm:max-w-xs"
        />
        <Button
          type="submit"
          variant="primary"
          className="self-start max-lg:h-11"
          disabled={!online}
          loading={save.isPending}
        >
          Set up petty cash
        </Button>
      </form>
    </Card>
  )
}
