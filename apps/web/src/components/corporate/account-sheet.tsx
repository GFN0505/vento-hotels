// New corporate account / Edit Acme Energy Ltd (spec: "Corporate accounts", UI copy "Account
// sheet"): name, TIN, RC number, billing address, contact, billing email and Pays for. A name or TIN
// already used offers "Open Acme Energy Ltd". Archive and Restore take a reason. Closing with changes
// asks first; the hotel switch asks too ("Discard changes to Acme Energy Ltd?").
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { AccountDetail } from '@vento/shared'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EmailField } from '@/components/ui/email-field'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { errorCode, errorData, problemMessage } from '@/lib/errors'
import { focusFirstProblem } from '@/lib/forms'
import { useOnline } from '@/offline/connection'
import { ArchiveAccount } from './account-archive'
import * as F from './account-form-model'
import { useGuardedClose } from './use-guarded-close'

type Props = { account?: AccountDetail | undefined; onClose: () => void }

const PAYS_FOR_HINTS = {
  room_nights: 'The room and any breakfast in the rate. Extras stay with the guest.',
  everything: 'Every charge goes to the company: room nights, meals, laundry and the rest.',
  nothing: 'The company has rates only. The guest pays at check-out.',
} as const

type Taken = { accountId: string; message: string; name: string }

export function AccountSheet({ account, onClose }: Props) {
  const formId = useId()
  const online = useOnline()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [form, setForm] = useState(() => F.accountForm(account))
  const [problems, setProblems] = useState<F.AccountProblems>({})
  const [taken, setTaken] = useState<Taken>()
  const dirty = F.accountDirty(form, account)
  const guard = useGuardedClose(
    dirty,
    onClose,
    account ? `Discard changes to ${account.name}?` : 'Discard this account?',
  )
  const set = (change: Partial<F.AccountForm>) => setForm((f) => ({ ...f, ...change }))
  const readOnly = Boolean(account?.archived)

  const save = useMutation({
    mutationFn: () =>
      account
        ? api.corporate.update(F.updateInput(account, form))
        : api.corporate.create(F.createInput(form)),
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: orpc.corporate.key() })
      toast.success(account ? 'Changes saved' : `${saved.name} added · ${saved.number}`)
      onClose()
      if (!account) {
        void navigate({ to: '/corporate/$accountId', params: { accountId: saved.id } })
      }
    },
    onError: (error) => {
      const code = errorCode(error)
      const data = errorData(error)
      if (code === 'ACCOUNT_NAME_TAKEN' || code === 'ACCOUNT_TIN_TAKEN') {
        // "Acme Energy Ltd already exists (CL-0001)." names the account that has it.
        const message = problemMessage(error)
        setTaken({
          accountId: String(data.accountId ?? ''),
          message,
          name: /^(.+?) already exists/.exec(message)?.[1] ?? form.name.trim(),
        })
        setProblems({})
        return
      }
      const field = code === 'TIN_REQUIRED_FOR_CREDIT' ? 'tin' : 'form'
      setProblems({ [field]: problemMessage(error) })
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const found = F.checkAccount(form)
    setProblems(found)
    setTaken(undefined)
    if (Object.keys(found).length > 0) {
      return focusFirstProblem(event.currentTarget, F.ACCOUNT_FIELDS, found)
    }
    save.mutate()
  }

  const title = account ? `Edit ${account.name}` : 'New corporate account'
  const footer = guard.bar ?? (
    <>
      <span className="grow" />
      {!online ? <span className="text-sm text-text-3">Changes need a connection.</span> : null}
      <Button onClick={guard.close} disabled={save.isPending}>
        {readOnly ? 'Close' : 'Cancel'}
      </Button>
      {readOnly ? null : (
        <Button
          type="submit"
          form={formId}
          variant="primary"
          disabled={!online || (Boolean(account) && !dirty)}
          loading={save.isPending}
        >
          {account ? 'Save changes' : 'Add corporate account'}
        </Button>
      )}
    </>
  )

  return (
    <Sheet
      open
      onClose={() => (save.isPending ? undefined : guard.close())}
      title={title}
      description={
        account
          ? `${account.number} · shared by every hotel in the group`
          : 'One account per company, shared by every hotel in the group. Credit and terms are set by finance afterwards.'
      }
      footer={footer}
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-5">
        {problems.form ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problems.form}
          </p>
        ) : null}
        {taken?.accountId ? (
          <p
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-sm bg-am-bg px-3 py-2 text-am"
          >
            <span className="grow">{taken.message}</span>
            <Button
              size="sm"
              className="max-lg:h-11"
              onClick={() => {
                onClose()
                void navigate({
                  to: '/corporate/$accountId',
                  params: { accountId: taken.accountId },
                })
              }}
            >
              Open {taken.name}
            </Button>
          </p>
        ) : null}
        <Field
          label="Name"
          name="name"
          value={form.name}
          maxLength={120}
          placeholder="e.g. Acme Energy Ltd"
          disabled={readOnly}
          error={problems.name}
          validate={(value) => F.checkAccount({ ...form, name: value }).name}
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
            inputMode="numeric"
            autoCorrect="off"
            spellCheck={false}
            hint="Needed before the account gets credit. Invoices carry it."
            disabled={readOnly}
            error={problems.tin}
            validate={F.fieldProblem('tin')}
            onChange={(event) => set({ tin: event.target.value })}
            className="num max-lg:h-11"
          />
          <Field
            label="RC number"
            name="rcNumber"
            value={form.rcNumber}
            maxLength={20}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            hint="e.g. RC 845512"
            disabled={readOnly}
            error={problems.rcNumber}
            validate={F.fieldProblem('rcNumber')}
            onChange={(event) => set({ rcNumber: event.target.value })}
            className="num max-lg:h-11"
          />
        </div>
        <Field
          label="Billing address"
          name="billingAddress"
          value={form.billingAddress}
          maxLength={200}
          hint="Printed under Bill to on invoices"
          disabled={readOnly}
          error={problems.billingAddress}
          onChange={(event) => set({ billingAddress: event.target.value })}
          className="max-lg:h-11"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Contact name"
            name="contactName"
            value={form.contactName}
            maxLength={80}
            autoComplete="off"
            disabled={readOnly}
            error={problems.contactName}
            onChange={(event) => set({ contactName: event.target.value })}
            className="max-lg:h-11"
          />
          <Field
            label="Contact phone"
            name="contactPhone"
            type="tel"
            inputMode="tel"
            value={form.contactPhone}
            maxLength={30}
            autoComplete="off"
            placeholder={account?.maskedContactPhone ? undefined : '+234 809 441 0021'}
            hint={
              account?.maskedContactPhone
                ? `Leave blank to keep ${account.maskedContactPhone}`
                : undefined
            }
            disabled={readOnly}
            error={problems.contactPhone}
            validate={F.fieldProblem('contactPhone')}
            onChange={(event) => set({ contactPhone: event.target.value })}
            className="num max-lg:h-11"
          />
        </div>
        <EmailField
          label="Billing email"
          name="billingEmail"
          autoComplete="email"
          optional
          hint="Where invoices and statements go"
          value={form.billingEmail}
          onValueChange={(billingEmail) => set({ billingEmail })}
          error={problems.billingEmail}
        />
        <Segmented
          label="Pays for"
          value={form.paysFor}
          disabled={readOnly}
          hint={`${PAYS_FOR_HINTS[form.paysFor]}${account && form.paysFor !== account.paysFor ? ' New bookings only; booked stays keep their routing.' : ''}`}
          options={[
            { value: 'room_nights', label: 'Room nights' },
            { value: 'everything', label: 'Everything' },
            { value: 'nothing', label: 'Nothing (rates only)' },
          ]}
          onChange={(paysFor) => set({ paysFor })}
        />
      </form>
      {account ? <ArchiveAccount account={account} onDone={onClose} /> : null}
    </Sheet>
  )
}
