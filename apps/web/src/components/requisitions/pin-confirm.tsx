// Approve, Issue, Send and Receive: the person's own PIN confirms who did it (spec: "Permissions").
// A wrong PIN keeps the same idempotency key, so a retry can't do it twice; anything else starts a
// fresh one when tried again. The PIN lives only in this dialog's state, cleared after every try.
import { useMutation } from '@tanstack/react-query'
import { newId, PIN_LENGTH } from '@vento/shared'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { PinPad } from '@/components/ui/pin-pad'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

type Props<T> = {
  title: string
  description: string
  confirmLabel: string
  run: (pin: string, idempotencyKey: string) => Promise<T>
  onClose: () => void
  onDone: (result: T) => void
}

const KEEPS_KEY = ['WRONG_PIN', 'PIN_LOCKED', 'PIN_NEEDS_RESET', 'NEEDS_PIN']
const LOCKED = ['PIN_LOCKED', 'PIN_NEEDS_RESET', 'NEEDS_PIN']

export function PinConfirm<T>({
  title,
  description,
  confirmLabel,
  run,
  onClose,
  onDone,
}: Props<T>) {
  const online = useOnline()
  const key = useRef(newId())
  const [pin, setPin] = useState('')
  const [shake, setShake] = useState(0)
  const [problem, setProblem] = useState<{ message: string; locked: boolean }>()
  const go = useMutation({
    mutationFn: (entered: string) => run(entered, key.current),
    onSuccess: onDone,
    onError: (error) => {
      const code = errorCode(error) ?? ''
      if (!KEEPS_KEY.includes(code)) key.current = newId()
      setPin('')
      setShake((n) => n + 1)
      setProblem({ message: problemMessage(error), locked: LOCKED.includes(code) })
    },
  })
  const submit = () => {
    if (pin.length !== PIN_LENGTH || go.isPending || !online) return
    go.mutate(pin)
  }
  return (
    <Dialog
      open
      onClose={() => (go.isPending ? undefined : onClose())}
      title={title}
      description={description}
      className="max-w-[360px]"
    >
      <div className="flex flex-col items-center gap-3 pt-1">
        <p className="text-center text-sm text-text-2">Enter your PIN. Typing digits works too.</p>
        <PinPad
          size="md"
          length={pin.length}
          shake={shake}
          error={Boolean(problem)}
          disabled={!online || go.isPending || Boolean(problem?.locked)}
          keyboard
          onDigit={(digit) => {
            setProblem(undefined)
            setPin((now) => (now.length < PIN_LENGTH ? now + digit : now))
          }}
          onErase={() => setPin((now) => now.slice(0, -1))}
          onEnter={submit}
        />
        <p role="alert" className="min-h-5 text-center text-sm text-ro">
          {problem?.message ?? ''}
        </p>
        <Button
          variant="primary"
          size="lg"
          className="w-full max-w-[236px]"
          disabled={!online || pin.length !== PIN_LENGTH || Boolean(problem?.locked)}
          loading={go.isPending}
          onClick={submit}
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  )
}
