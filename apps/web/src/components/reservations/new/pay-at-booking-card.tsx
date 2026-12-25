// Review & book's Payment card for a rate paid at booking (decision 0053): the deposit is filled in;
// cash or POS on the person's open shift, taken in the booking's own step.
import type { PaymentOptions } from '@vento/shared'
import type { Line } from '@/components/folio/format'
import { type LineProblems, PaymentLines } from '@/components/folio/payment-lines'
import { naira } from '../format'

type Props = {
  due: string
  options: PaymentOptions | undefined
  lines: Line[]
  onChange: (lines: Line[]) => void
  problems: Record<string, LineProblems | undefined>
}

export function PayAtBookingCard({ due, options, lines, onChange, problems }: Props) {
  return (
    <section
      aria-labelledby="pay-at-booking-heading"
      className="flex flex-col gap-3 rounded-sm border border-border bg-surface p-3"
    >
      <h4 id="pay-at-booking-heading" className="font-semibold">
        Paid at booking · {naira(due)}
      </h4>
      <p className="text-sm text-text-2">
        This rate is booked only with its payment taken now, by cash or POS. A transfer or Paystack
        can't book it, because the money isn't seen yet.
      </p>
      {!options ? (
        <span className="h-16 animate-pulse rounded-sm bg-surface-2" />
      ) : !options.shift ? (
        <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
          Open a shift to take the payment, or pick another rate.
        </p>
      ) : (
        <PaymentLines
          options={options}
          balance={due}
          lines={lines}
          onChange={onChange}
          problems={problems}
        />
      )}
    </section>
  )
}
