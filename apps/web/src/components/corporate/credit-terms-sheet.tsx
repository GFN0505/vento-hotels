// Credit and terms · Acme Energy Ltd (spec: "Credit and terms", finance only): the credit limit
// (₦0.00 = no credit), payment terms in days and a reason, recorded with the person's name and in
// the owner's morning report. A limit above ₦0.00 needs the account's TIN.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type AccountDetail,
  creditLimitSchema,
  dec,
  paymentTermsSchema,
  toAmount,
} from '@vento/shared'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { clean } from '@/components/folio/format'
import { groupTyped, nairaField } from '@/components/rates/money-input'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { focusFirstProblem } from '@/lib/forms'
import { useOnline } from '@/offline/connection'
import { naira } from './format'
import { useGuardedClose } from './use-guarded-close'

type Form = { limit: string; terms: string; reason: string }
type Problems = Partial<Record<keyof Form | 'form', string>>

const limitProblem = (value: string) => {
  const parsed = creditLimitSchema.safeParse(clean(value) || '0')
  return parsed.success ? undefined : parsed.error.issues[0]?.message
}
const termsProblem = (value: string) => {
  const parsed = paymentTermsSchema.safeParse(Number(value.trim() || 'x'))
  return parsed.success ? undefined : 'Use 0 to 120 days'
}
const reasonProblem = (value: string) =>
  value.trim().length < 5 ? 'Say why, in a few words' : undefined

export function CreditTermsSheet({
  account,
  onClose,
}: {
  account: AccountDetail
  onClose: () => void
}) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const start: Form = {
    limit: nairaField(account.creditLimit) || '0',
    terms: String(account.paymentTermsDays),
    reason: '',
  }
  const [form, setForm] = useState(start)
  const [problems, setProblems] = useState<Problems>({})
  const dirty =
    form.limit !== start.limit || form.terms !== start.terms || form.reason.trim() !== ''
  const guard = useGuardedClose(dirty, onClose, `Discard changes to ${account.name}'s credit?`)
  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }))
  const save = useMutation({
    mutationFn: () =>
      api.corporate.setCredit({
        accountId: account.id,
        version: account.version,
        creditLimit: toAmount(clean(form.limit) || '0'),
        paymentTermsDays: Number(form.terms),
        reason: form.reason.trim(),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: orpc.corporate.key() })
      toast.success('Credit and terms saved')
      onClose()
    },
    onError: (error) => setProblems({ form: problemMessage(error) }),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const found: Problems = {}
    const l = limitProblem(form.limit)
    const t = termsProblem(form.terms)
    const r = reasonProblem(form.reason)
    if (l) found.limit = l
    if (t) found.terms = t
    if (r) found.reason = r
    setProblems(found)
    if (Object.keys(found).length) {
      return focusFirstProblem(event.currentTarget, ['limit', 'terms', 'reason'], found)
    }
    save.mutate()
  }

  const typed = clean(form.limit)
  const noTin = !account.tin && /^\d/.test(typed) && dec(typed || '0').greaterThan(0)
  return (
    <Sheet
      open
      onClose={() => (save.isPending ? undefined : guard.close())}
      title={`Credit and terms · ${account.name}`}
      description={`Now ${dec(account.creditLimit).isZero() ? 'no credit' : `${naira(account.creditLimit)} credit`} · ${account.paymentTermsDays}-day terms`}
      footer={
        guard.bar ?? (
          <>
            <span className="grow" />
            {!online ? (
              <span className="text-sm text-text-3">Changes need a connection.</span>
            ) : null}
            <Button onClick={guard.close} disabled={save.isPending}>
              Cancel
            </Button>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              disabled={!online || !dirty}
              loading={save.isPending}
            >
              Save credit and terms
            </Button>
          </>
        )
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-5">
        {problems.form ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problems.form}
          </p>
        ) : null}
        {noTin ? (
          <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
            Add {account.name}'s TIN before giving it credit. Invoices carry it.
          </p>
        ) : null}
        <Field
          label="Credit limit"
          name="limit"
          prefix="₦"
          inputMode="decimal"
          autoComplete="off"
          value={form.limit}
          hint="₦0.00 means no credit: the folio is paid at check-out."
          error={problems.limit}
          validate={limitProblem}
          onChange={(event) => set({ limit: event.target.value })}
          onBlur={(event) => set({ limit: groupTyped(event.target.value) })}
          className="num max-lg:h-11"
          data-autofocus
        />
        <Field
          label="Payment terms"
          name="terms"
          inputMode="numeric"
          suffix="days from the invoice"
          value={form.terms}
          error={problems.terms}
          validate={termsProblem}
          onChange={(event) => set({ terms: event.target.value })}
          className="num max-lg:h-11"
        />
        <Field
          label="Reason"
          name="reason"
          maxLength={200}
          value={form.reason}
          hint="Recorded with your name. The owner sees credit changes in the morning report."
          error={problems.reason}
          validate={reasonProblem}
          onChange={(event) => set({ reason: event.target.value })}
          className="max-lg:h-11"
        />
      </form>
    </Sheet>
  )
}
