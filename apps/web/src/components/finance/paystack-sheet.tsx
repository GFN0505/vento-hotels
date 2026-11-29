// The Paystack sheet: connect (the secret key, where Paystack pays into, who pays the fee), connect
// demo Paystack (local only), change key, change settings, or add a fee rate version. The key is
// checked with Paystack by the server and never comes back.
import { useMutation } from '@tanstack/react-query'
import { addDays, type FeePayer, type PaystackCard } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { Sheet } from '@/components/ui/sheet'
import { orpc } from '@/lib/api'
import { errorData, problemMessage } from '@/lib/errors'

export type PaystackSheetMode = 'connect' | 'demo' | 'key' | 'settings' | 'rate'

type Props = {
  mode: PaystackSheetMode
  card: PaystackCard
  propertyId: string
  onSaved: (card: PaystackCard) => void
  onClose: () => void
}

const TITLES: Record<PaystackSheetMode, string> = {
  connect: 'Connect Paystack',
  demo: 'Connect demo Paystack',
  key: 'Change key',
  settings: 'Paystack settings',
  rate: 'Add fee rate',
}

const today = () => new Date().toISOString().slice(0, 10)

export function PaystackSheet({ mode, card, propertyId, onSaved, onClose }: Props) {
  const connection = card.connection
  const [secretKey, setSecretKey] = useState('')
  const [paysInto, setPaysInto] = useState(
    connection?.paysInto.id ?? card.bankAccounts[0]?.id ?? '',
  )
  const [feePayer, setFeePayer] = useState<FeePayer>(connection?.feePayer ?? 'guest')
  const [rate, setRate] = useState({
    percent: '1.5',
    flat: '100.00',
    flatWaivedBelow: '2500.00',
    cap: '2000.00',
    effectiveFrom: addDays(today(), 1),
    source: '',
  })
  const [problem, setProblem] = useState<{ message: string; field?: string }>()
  const connect = useMutation(orpc.paystack.connection.connect.mutationOptions())
  const changeKey = useMutation(orpc.paystack.connection.changeKey.mutationOptions())
  const update = useMutation(orpc.paystack.connection.update.mutationOptions())
  const addRate = useMutation(orpc.paystack.connection.addFeeRate.mutationOptions())
  const pending = connect.isPending || changeKey.isPending || update.isPending || addRate.isPending

  const submit = async () => {
    setProblem(undefined)
    try {
      const next =
        mode === 'connect' || mode === 'demo'
          ? await connect.mutateAsync({
              propertyId,
              ...(mode === 'demo' ? { demo: true } : { secretKey: secretKey.trim() }),
              paysIntoBankAccountId: paysInto,
              feePayer,
            })
          : mode === 'key'
            ? await changeKey.mutateAsync({ propertyId, secretKey: secretKey.trim() })
            : mode === 'settings'
              ? await update.mutateAsync({ propertyId, paysIntoBankAccountId: paysInto, feePayer })
              : await addRate.mutateAsync({ propertyId, ...rate })
      onSaved(next)
      toast.success(
        mode === 'key'
          ? 'Key changed'
          : mode === 'rate'
            ? 'Fee rate added'
            : mode === 'settings'
              ? 'Paystack saved'
              : 'Paystack connected',
      )
      onClose()
    } catch (error) {
      const field = errorData(error).field
      setProblem({
        message: problemMessage(error),
        ...(typeof field === 'string' ? { field } : {}),
      })
    }
  }

  const keyField = (
    <Field
      label="Secret key"
      hint="From Paystack › Settings › API keys & webhooks. Shown once; Vento keeps it encrypted."
      type="password"
      autoComplete="off"
      spellCheck={false}
      value={secretKey}
      error={problem?.field === 'secretKey' ? problem.message : undefined}
      onChange={(event) => setSecretKey(event.target.value)}
    />
  )
  const settingsFields = (
    <>
      {card.bankAccounts.length ? (
        <Segmented
          label="Paystack pays into"
          value={paysInto}
          options={card.bankAccounts.map((a) => ({ value: a.id, label: a.label }))}
          onChange={setPaysInto}
        />
      ) : (
        <p role="alert" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
          Add one of {card.entityName}'s naira bank accounts first: Paystack pays into it.
        </p>
      )}
      <Segmented
        label="Who pays the Paystack fee"
        value={feePayer}
        options={[
          { value: 'guest', label: 'The guest' },
          { value: 'hotel', label: 'The hotel' },
        ]}
        onChange={setFeePayer}
      />
    </>
  )

  return (
    <Sheet
      open
      onClose={onClose}
      title={TITLES[mode]}
      description={card.entityName}
      footer={
        <span className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-11"
            loading={pending}
            disabled={(mode === 'connect' || mode === 'demo') && !paysInto}
            onClick={() => void submit()}
          >
            {mode === 'connect' || mode === 'demo'
              ? 'Connect'
              : mode === 'key'
                ? 'Change key'
                : 'Save'}
          </Button>
        </span>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        {mode === 'connect' ? keyField : null}
        {mode === 'demo' ? (
          <p className="text-sm text-text-2">
            Demo Paystack moves no money: payments confirm from the demo box at the desk. Local
            servers only.
          </p>
        ) : null}
        {mode === 'key' ? keyField : null}
        {mode === 'connect' || mode === 'demo' || mode === 'settings' ? settingsFields : null}
        {mode === 'rate' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Percentage (%)"
              inputMode="decimal"
              value={rate.percent}
              onChange={(event) => setRate({ ...rate, percent: event.target.value })}
            />
            <Field
              label="Flat fee"
              prefix="₦"
              inputMode="decimal"
              value={rate.flat}
              onChange={(event) => setRate({ ...rate, flat: event.target.value })}
            />
            <Field
              label="Flat fee waived under"
              prefix="₦"
              inputMode="decimal"
              value={rate.flatWaivedBelow}
              onChange={(event) => setRate({ ...rate, flatWaivedBelow: event.target.value })}
            />
            <Field
              label="Capped at"
              prefix="₦"
              inputMode="decimal"
              value={rate.cap}
              onChange={(event) => setRate({ ...rate, cap: event.target.value })}
            />
            <Field
              label="From"
              type="date"
              value={rate.effectiveFrom}
              error={problem?.field === 'effectiveFrom' ? problem.message : undefined}
              onChange={(event) => setRate({ ...rate, effectiveFrom: event.target.value })}
            />
            <Field
              label="Source"
              hint="E.g. our Paystack agreement of 1 Dec 2026"
              value={rate.source}
              onChange={(event) => setRate({ ...rate, source: event.target.value })}
            />
          </div>
        ) : null}
        {problem && !['secretKey', 'effectiveFrom'].includes(problem.field ?? '') ? (
          <p role="alert" className="text-sm text-ro">
            {problem.message}
          </p>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Sheet>
  )
}
