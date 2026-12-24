// New supplier / Edit Bariga Fresh Fish Ltd (spec: stage-5-suppliers-bills, "User flow" 1): name,
// TIN, RC number, contact, address, bank (all or none), WHT category and payee type, in one form.
// Changing a supplier's bank tells the owners (the API raises the exception and sends the email);
// the sheet says so before saving. Archive and restore ask for a reason.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  PAYEE_TYPE_LABELS,
  PAYEE_TYPES,
  type Supplier,
  type SupplierFieldsInput,
  supplierEditSchema,
  supplierFieldsSchema,
  WHT_CATEGORIES,
  WHT_CATEGORY_LABELS,
} from '@vento/shared'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { useGuardedClose } from '@/components/corporate/use-guarded-close'
import { Button } from '@/components/ui/button'
import { EmailField } from '@/components/ui/email-field'
import { Field } from '@/components/ui/field'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { SelectField } from '@/components/ui/select-field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { focusFirstProblem } from '@/lib/forms'
import { useOnline } from '@/offline/connection'

type Form = {
  name: string
  tin: string
  rcNumber: string
  contactName: string
  phone: string
  email: string
  address: string
  bankName: string
  accountNumber: string
  accountName: string
  whtCategory: string
  payeeType: string
}
type Problems = Partial<Record<keyof Form | 'form', string>>
const FIELDS: readonly (keyof Form)[] = [
  'name',
  'tin',
  'rcNumber',
  'contactName',
  'phone',
  'email',
  'address',
  'bankName',
  'accountNumber',
  'accountName',
  'whtCategory',
  'payeeType',
]

const formOf = (s?: Supplier): Form => ({
  name: s?.name ?? '',
  tin: s?.tin ?? '',
  rcNumber: s?.rcNumber ?? '',
  contactName: s?.contactName ?? '',
  // Never the number on file (privacy gaps): blank keeps it.
  phone: '',
  email: s?.email ?? '',
  address: s?.address ?? '',
  bankName: s?.bankName ?? '',
  accountNumber: '',
  accountName: s?.accountName ?? '',
  whtCategory: s?.whtCategory ?? '',
  payeeType: s?.payeeType ?? 'company',
})

const inputOf = (form: Form) => form as unknown as SupplierFieldsInput

// An edit may leave the phone and account number blank to keep the ones on file.
function check(form: Form, editing = false): Problems {
  const schema = editing ? supplierEditSchema : supplierFieldsSchema
  const parsed = schema.safeParse(inputOf(form))
  if (parsed.success) return {}
  const problems: Problems = {}
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as keyof Form | undefined
    if (field && !problems[field]) problems[field] = issue.message
  }
  return problems
}

const digits = (value: string) => value.replace(/[\s-]/g, '')

export function SupplierSheet({ supplier, onClose }: { supplier?: Supplier; onClose: () => void }) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const [form, setForm] = useState(() => formOf(supplier))
  const [problems, setProblems] = useState<Problems>({})
  const dirty = JSON.stringify(form) !== JSON.stringify(formOf(supplier))
  const guard = useGuardedClose(
    dirty,
    onClose,
    supplier ? `Discard changes to ${supplier.name}?` : 'Discard this supplier?',
  )
  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }))
  const editing = Boolean(supplier)
  const validate = (next: Form) => check(next, editing)
  // A typed account number is a change (the form never holds the one on file).
  const bankChanged =
    editing &&
    (form.bankName.trim().toLowerCase() !== (supplier?.bankName ?? '').toLowerCase() ||
      digits(form.accountNumber) !== '')

  const save = useMutation({
    mutationFn: () =>
      supplier
        ? api.suppliers.update({
            ...inputOf(form),
            supplierId: supplier.id,
            version: supplier.version,
          })
        : api.suppliers.create(inputOf(form)),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.suppliers.key() })
      toast.success(supplier ? 'Changes saved' : `${saved.name} added`)
      onClose()
    },
    onError: (error) => setProblems({ form: problemMessage(error) }),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const found = validate(form)
    setProblems(found)
    if (Object.keys(found).length > 0) return focusFirstProblem(event.currentTarget, FIELDS, found)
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
        disabled={!online || (Boolean(supplier) && !dirty)}
        loading={save.isPending}
      >
        {supplier ? 'Save changes' : 'Add supplier'}
      </Button>
    </>
  )

  return (
    <Sheet
      open
      onClose={() => (save.isPending ? undefined : guard.close())}
      title={supplier ? `Edit ${supplier.name}` : 'New supplier'}
      description="One record per supplier, shared by every hotel in the group."
      footer={footer}
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-5">
        {problems.form ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problems.form}
          </p>
        ) : null}
        <Field
          label="Name"
          name="name"
          value={form.name}
          maxLength={120}
          placeholder="e.g. Bariga Fresh Fish Ltd"
          error={problems.name}
          validate={(value) => validate({ ...form, name: value }).name}
          onChange={(event) => set({ name: event.target.value })}
          className="max-lg:h-11"
          data-autofocus
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="TIN"
            name="tin"
            value={form.tin}
            maxLength={20}
            autoComplete="off"
            hint="Optional. Without it, WHT is at the higher rate."
            error={problems.tin}
            validate={(value) => validate({ ...form, tin: value }).tin}
            onChange={(event) => set({ tin: event.target.value })}
            className="num max-lg:h-11"
          />
          <Field
            label="RC number"
            name="rcNumber"
            value={form.rcNumber}
            maxLength={20}
            autoComplete="off"
            hint="Optional, e.g. RC 1184402"
            error={problems.rcNumber}
            validate={(value) => validate({ ...form, rcNumber: value }).rcNumber}
            onChange={(event) => set({ rcNumber: event.target.value })}
            className="num max-lg:h-11"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="WHT category"
            name="whtCategory"
            value={form.whtCategory}
            placeholder="Pick what they supply"
            error={problems.whtCategory}
            options={WHT_CATEGORIES.map((c) => ({ value: c, label: WHT_CATEGORY_LABELS[c] }))}
            onChange={(event) => set({ whtCategory: event.target.value })}
          />
          <SelectField
            label="Payee type"
            name="payeeType"
            value={form.payeeType}
            error={problems.payeeType}
            options={PAYEE_TYPES.map((p) => ({ value: p, label: PAYEE_TYPE_LABELS[p] }))}
            onChange={(event) => set({ payeeType: event.target.value })}
          />
        </div>
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 font-semibold">Contact</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Contact person"
              name="contactName"
              value={form.contactName}
              maxLength={80}
              autoComplete="off"
              error={problems.contactName}
              onChange={(event) => set({ contactName: event.target.value })}
              className="max-lg:h-11"
            />
            <Field
              label="Phone"
              name="phone"
              type="tel"
              inputMode="tel"
              value={form.phone}
              maxLength={30}
              autoComplete="off"
              placeholder={supplier?.maskedPhone ? undefined : '+234 802 555 0199'}
              hint={
                supplier?.maskedPhone ? `Leave blank to keep ${supplier.maskedPhone}` : undefined
              }
              error={problems.phone}
              validate={(value) => validate({ ...form, phone: value }).phone}
              onChange={(event) => set({ phone: event.target.value })}
              className="num max-lg:h-11"
            />
          </div>
          <EmailField
            label="Email"
            name="email"
            autoComplete="email"
            optional
            value={form.email}
            onValueChange={(email) => set({ email })}
            error={problems.email}
          />
          <Field
            label="Address"
            name="address"
            value={form.address}
            maxLength={200}
            autoComplete="off"
            error={problems.address}
            onChange={(event) => set({ address: event.target.value })}
            className="max-lg:h-11"
          />
        </fieldset>
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 font-semibold">Bank</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Bank"
              name="bankName"
              value={form.bankName}
              maxLength={60}
              autoComplete="off"
              placeholder="e.g. Access Bank"
              error={problems.bankName}
              onChange={(event) => set({ bankName: event.target.value })}
              className="max-lg:h-11"
            />
            <Field
              label="Account number"
              name="accountNumber"
              value={form.accountNumber}
              inputMode="numeric"
              maxLength={13}
              autoComplete="off"
              hint={
                supplier?.accountLast4
                  ? `Leave blank to keep ••••${supplier.accountLast4}`
                  : undefined
              }
              error={problems.accountNumber}
              validate={(value) =>
                validate({ ...form, accountNumber: value, bankName: 'x', accountName: 'x' })
                  .accountNumber
              }
              onChange={(event) => set({ accountNumber: event.target.value })}
              className="num max-lg:h-11"
            />
          </div>
          <Field
            label="Account name"
            name="accountName"
            value={form.accountName}
            maxLength={120}
            autoComplete="off"
            hint="As the bank shows it"
            error={problems.accountName}
            onChange={(event) => set({ accountName: event.target.value })}
            className="max-lg:h-11"
          />
          {bankChanged ? (
            <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
              Changing the bank is shown on the owner's daily report and emailed to the owners when
              the supplier has bills.
            </p>
          ) : null}
        </fieldset>
      </form>
      {supplier ? <ArchiveSupplier supplier={supplier} onDone={onClose} /> : null}
    </Sheet>
  )
}

function ArchiveSupplier({ supplier, onDone }: { supplier: Supplier; onDone: () => void }) {
  const noteId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const [asking, setAsking] = useState(false)
  const archived = supplier.archived
  const run = useMutation({
    mutationFn: (reason: string) =>
      archived
        ? api.suppliers.restore({ supplierId: supplier.id, reason })
        : api.suppliers.archive({ supplierId: supplier.id, reason }),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.suppliers.key() })
      toast.success(`${saved.name} ${archived ? 'restored' : 'archived'}`)
      setAsking(false)
      onDone()
    },
  })
  const label = archived ? 'Restore supplier' : 'Archive supplier'
  return (
    <section
      aria-labelledby={`${noteId}-title`}
      className="mt-6 flex flex-col items-start gap-2 rounded-lg border border-border p-4"
    >
      <h3 id={`${noteId}-title`} className={archived ? 'font-semibold' : 'font-semibold text-ro'}>
        {label}
      </h3>
      <p id={noteId} className="text-sm text-text-2">
        {archived
          ? `Archived: ${supplier.archiveReason ?? ''}. Restored, it can get new bills again.`
          : "It can't get new bills. Its bills stay, and what's owed can still be paid."}
      </p>
      <Button
        variant={archived ? 'default' : 'danger'}
        className="max-lg:h-11"
        disabled={!online}
        aria-describedby={noteId}
        onClick={() => setAsking(true)}
      >
        {label}
      </Button>
      <ReasonDialog
        open={asking}
        title={`${archived ? 'Restore' : 'Archive'} ${supplier.name}?`}
        label="Reason"
        confirmLabel={label}
        destructive={!archived}
        pending={run.isPending}
        error={run.error ? problemMessage(run.error) : undefined}
        maxLength={200}
        onConfirm={(reason) => run.mutate(reason)}
        onClose={() => setAsking(false)}
      />
    </section>
  )
}
