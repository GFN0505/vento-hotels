// Demo Paystack's box (local and test servers only; the server refuses it anywhere else): plays
// the guest paying, paying a different amount, or the account expiring.
import { useMutation } from '@tanstack/react-query'
import type { PaymentRequestView } from '@vento/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { naira } from './format'

type Props = { request: PaymentRequestView; onChange: (request: PaymentRequestView) => void }

export function PaystackDemoBox({ request, onChange }: Props) {
  const demo = useMutation(orpc.paymentRequests.demo.mutationOptions())
  const [failure, setFailure] = useState<string>()
  const play = async (outcome: 'pay' | 'pay_different' | 'expire') => {
    setFailure(undefined)
    try {
      onChange(await demo.mutateAsync({ id: request.id, outcome }))
    } catch (error) {
      setFailure(problemMessage(error))
    }
  }
  return (
    <section
      aria-label="Demo Paystack"
      className="flex flex-col gap-2 rounded-sm border border-dashed border-border-strong p-3"
    >
      <p className="text-sm font-medium text-text-2">Demo Paystack · local only</p>
      <span className="flex flex-wrap gap-2">
        <Button className="max-lg:h-11" disabled={demo.isPending} onClick={() => void play('pay')}>
          Guest pays {naira(request.gross)}
        </Button>
        <Button
          className="max-lg:h-11"
          disabled={demo.isPending}
          onClick={() => void play('pay_different')}
        >
          Guest pays a different amount
        </Button>
        <Button
          variant="ghost"
          className="max-lg:h-11"
          disabled={demo.isPending}
          onClick={() => void play('expire')}
        >
          Expire now
        </Button>
      </span>
      {failure ? (
        <p role="alert" className="text-sm text-ro">
          {failure}
        </p>
      ) : null}
    </section>
  )
}
