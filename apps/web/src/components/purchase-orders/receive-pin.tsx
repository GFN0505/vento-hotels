// Receive: the receiver's PIN confirms who signed for the delivery (spec: "Receiving"). A wrong PIN
// keeps the same receipt (same idempotency key); anything else starts a fresh one when tried again.
// The PIN lives only in this dialog's state and is cleared after every try.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { newId, PIN_LENGTH, type PurchaseOrderDetail, type ReceiveGoodsInput } from '@vento/shared'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { PinPad } from '@/components/ui/pin-pad'
import { api, orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { naira } from './format'

type Props = {
  body: Omit<ReceiveGoodsInput, 'pin' | 'idempotencyKey'>
  value: string
  lines: number
  onClose: () => void
  onDone: (order: PurchaseOrderDetail) => void
}

const KEEPS_KEY = ['WRONG_PIN', 'PIN_LOCKED', 'PIN_NEEDS_RESET', 'NEEDS_PIN']

export function ReceiveDialog({ body, value, lines, onClose, onDone }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const key = useRef(newId())
  const [pin, setPin] = useState('')
  const [shake, setShake] = useState(0)
  const [problem, setProblem] = useState<{ message: string; locked: boolean }>()
  const receive = useMutation({
    mutationFn: (entered: string) =>
      api.purchaseOrders.receive({ ...body, pin: entered, idempotencyKey: key.current }),
    onSuccess: (order) => {
      void client.invalidateQueries({ queryKey: orpc.purchaseOrders.key() })
      void client.invalidateQueries({ queryKey: orpc.stores.key() })
      onDone(order)
    },
    onError: (error) => {
      const code = errorCode(error) ?? ''
      if (!KEEPS_KEY.includes(code)) key.current = newId()
      setPin('')
      setShake((n) => n + 1)
      setProblem({
        message: problemMessage(error),
        locked: ['PIN_LOCKED', 'PIN_NEEDS_RESET', 'NEEDS_PIN'].includes(code),
      })
    },
  })
  const go = () => {
    if (pin.length !== PIN_LENGTH || receive.isPending || !online) return
    receive.mutate(pin)
  }
  return (
    <Dialog
      open
      onClose={() => (receive.isPending ? undefined : onClose())}
      title="Receive"
      description={`${lines} ${lines === 1 ? 'line' : 'lines'} · ${naira(value)} at the ordered price.`}
      className="max-w-[360px]"
    >
      <div className="flex flex-col items-center gap-3 pt-1">
        <p className="text-center text-sm text-text-2">Enter your PIN. Typing digits works too.</p>
        <PinPad
          size="md"
          length={pin.length}
          shake={shake}
          error={Boolean(problem)}
          disabled={!online || receive.isPending || Boolean(problem?.locked)}
          keyboard
          onDigit={(digit) => {
            setProblem(undefined)
            setPin((now) => (now.length < PIN_LENGTH ? now + digit : now))
          }}
          onErase={() => setPin((now) => now.slice(0, -1))}
          onEnter={go}
        />
        <p role="alert" className="min-h-5 text-center text-sm text-ro">
          {problem?.message ?? ''}
        </p>
        <Button
          variant="primary"
          size="lg"
          className="w-full max-w-[236px]"
          disabled={!online || pin.length !== PIN_LENGTH || Boolean(problem?.locked)}
          loading={receive.isPending}
          onClick={go}
        >
          Receive
        </Button>
      </div>
    </Dialog>
  )
}
