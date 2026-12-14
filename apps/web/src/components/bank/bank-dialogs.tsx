// The Bank page's two dialogs, loaded when opened: Type closing balance (the statement's balance at
// the month's end, recorded with the name) and Sign off (the PIN; wrong tries count with the lock
// screen's). Loaded lazily by the page.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { monthLabel, newId, PIN_LENGTH, type ReconciliationView } from '@vento/shared'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { PinPad } from '@/components/ui/pin-pad'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { cleanBalance, signedNaira } from './format'

type Props = { view: ReconciliationView; dialog: 'closing' | 'sign'; onClose: () => void }

export function BankDialogs({ view, dialog, onClose }: Props) {
  return dialog === 'closing' ? (
    <ClosingDialog view={view} onClose={onClose} />
  ) : (
    <SignOffDialog view={view} onClose={onClose} />
  )
}

function useRefresh() {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: orpc.bank.key() })
}

function ClosingDialog({ view, onClose }: Omit<Props, 'dialog'>) {
  const online = useOnline()
  const refresh = useRefresh()
  const formId = useId()
  const key = useRef(newId())
  const [text, setText] = useState(view.figures?.closing.balance ?? '')
  const [problem, setProblem] = useState<string>()
  const save = useMutation(orpc.bank.setClosing.mutationOptions())
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const balance = cleanBalance(text)
    if (balance === null) return setProblem('Enter the closing balance, up to 2 decimals.')
    try {
      await save.mutateAsync({
        idempotencyKey: key.current,
        bankAccountId: view.account.id,
        month: view.month,
        balance,
      })
      toast.success(`Closing balance ${signedNaira(balance)} saved`)
      void refresh()
      onClose()
    } catch (error) {
      key.current = newId()
      setProblem(problemMessage(error))
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Type closing balance"
      description={`${view.account.short} · the statement's balance at the end of ${monthLabel(view.month)}.`}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={!online}
            loading={save.isPending}
          >
            Save
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field
          label="Statement closing balance"
          prefix="₦"
          inputMode="decimal"
          autoComplete="off"
          value={text}
          error={problem}
          hint="A minus for an overdraft."
          onChange={(event) => {
            setText(event.target.value)
            setProblem(undefined)
          }}
        />
      </form>
    </Dialog>
  )
}

function SignOffDialog({ view, onClose }: Omit<Props, 'dialog'>) {
  const online = useOnline()
  const refresh = useRefresh()
  const key = useRef(newId())
  const sign = useMutation(orpc.bank.signOff.mutationOptions())
  const [pin, setPin] = useState('')
  const [shake, setShake] = useState(0)
  const [problem, setProblem] = useState<{ message: string; locked?: boolean }>()
  const submit = async () => {
    if (pin.length !== PIN_LENGTH || sign.isPending || !online) return
    try {
      await sign.mutateAsync({
        idempotencyKey: key.current,
        bankAccountId: view.account.id,
        month: view.month,
        pin,
      })
      toast.success(`${monthLabel(view.month)} signed off`)
      void refresh()
      onClose()
    } catch (error) {
      const code = errorCode(error)
      key.current = newId()
      setPin('')
      setShake((n) => n + 1)
      setProblem({
        message: problemMessage(error),
        locked: code === 'PIN_LOCKED' || code === 'PIN_NEEDS_RESET' || code === 'NEEDS_PIN',
      })
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Sign off ${monthLabel(view.month)}`}
      description={`${view.account.short} · difference ${signedNaira(view.figures?.difference ?? '0.00')}. Enter your PIN. Typing digits works too.`}
      className="max-w-[360px]"
    >
      <div className="flex flex-col items-center gap-3 pt-1">
        <PinPad
          size="md"
          length={pin.length}
          shake={shake}
          error={Boolean(problem)}
          disabled={!online || sign.isPending || Boolean(problem?.locked)}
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
          loading={sign.isPending}
          onClick={() => void submit()}
        >
          Sign off
        </Button>
      </div>
    </Dialog>
  )
}
