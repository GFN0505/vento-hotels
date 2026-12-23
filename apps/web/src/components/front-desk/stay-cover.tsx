// The Stay covered block (spec "UI copy", design pattern addition): emerald when the stay is covered,
// amber with "₦186,000.00 not covered yet" when it isn't, and how it is (or isn't) covered line by
// line: the stay's total, payments counted, a Paystack request waiting, typed transfers that don't
// count yet (Ask to confirm), the company and its credit, and an approved Pay later. Not covered, it
// offers Take payment beside Pay later (steps-to-cut 1).
import { type CoverView, dec, formatMoney } from '@vento/shared'
import { Check, Clock3 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import type { PayLater, PayLaterWaiting } from './pay-later'

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

const METHOD_WORDS: Record<CoverView['payments'][number]['method'], string> = {
  cash: 'cash',
  bank_transfer: 'transfer',
  pos_terminal: 'POS',
  paystack: 'Paystack',
  city_ledger: 'city ledger',
  brought_forward: 'brought forward',
}

// "Deposit ₦150,000.00 · transfer · matched", "Paid today ₦186,000.00 · POS"
export function paymentLine(payment: CoverView['payments'][number]) {
  return [
    `${payment.deposit ? 'Deposit' : 'Paid'} ${naira(payment.amount)}`,
    METHOD_WORDS[payment.method],
    payment.how,
  ]
    .filter(Boolean)
    .join(' · ')
}

const minutesLeft = (iso: string) => Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60000))

export type CoverState = {
  // What's not covered now (online: the server's figure; offline: cached less what was taken here).
  notCovered: string
  covered: boolean
}

export function CoverBlock({
  cover,
  state,
  offline,
  payLater,
  waiting,
  canPayLater,
  onAskConfirm,
  onPayLater,
  onTakePayment,
}: {
  cover: CoverView | null
  state: CoverState
  // Offline: "Covered as of 13:02", or what to take.
  offline: { asOf: string | null; companyName: string | null } | null
  payLater: PayLater | undefined
  waiting: PayLaterWaiting | undefined
  canPayLater: boolean
  onAskConfirm?: (paymentId: string) => void
  onPayLater?: () => void
  // Steps-to-cut 1: take the payment right where "not covered" shows.
  onTakePayment?: () => void
}) {
  // "N min left" on a waiting Paystack request counts down: re-render each minute while one waits.
  const [, tick] = useState(0)
  const ticking = Boolean(cover?.paystack)
  useEffect(() => {
    if (!ticking) return
    const timer = setInterval(() => tick((n) => n + 1), 60_000)
    return () => clearInterval(timer)
  }, [ticking])
  const approved = payLater && dec(payLater.amount).greaterThanOrEqualTo(state.notCovered)
  const ok = state.covered || Boolean(approved)
  const company = cover?.company
  const short = company && dec(company.creditLeft).lessThan(company.routed)
  return (
    <section
      aria-label="Stay covered"
      className={cn(
        'flex flex-col gap-1.5 rounded-md px-3 py-2.5 text-sm',
        ok ? 'bg-em-bg' : 'bg-am-bg',
      )}
    >
      <p className={cn('flex items-center gap-1.5 font-semibold', ok ? 'text-em' : 'text-am')}>
        {ok ? <Check className="size-4" aria-hidden="true" /> : null}
        {state.covered ? (
          'Stay covered'
        ) : approved ? (
          <span className="num">
            Pay later approved{payLater.approverName ? ` by ${payLater.approverName}` : ''} ·{' '}
            {naira(state.notCovered)}
          </span>
        ) : (
          <span className="num">{naira(state.notCovered)} not covered yet</span>
        )}
      </p>
      {/* Always there, so going offline is announced. */}
      <span className="text-text-2 empty:hidden" aria-live="polite">
        {offline
          ? `${offline.asOf ? `Covered as of ${offline.asOf}` : 'As of the last load'}${offline.companyName ? ` · ${offline.companyName}` : ''}`
          : null}
      </span>
      {cover ? (
        <ul className="num flex flex-col gap-1 text-text-2">
          {company && dec(company.amount).greaterThan(0) ? (
            <li>
              Covered by {company.name} ·{' '}
              {company.pays === 'everything' ? 'everything' : 'room nights'}
            </li>
          ) : null}
          <li>Stay {naira(cover.total)} incl. taxes</li>
          {cover.payments.map((payment) => (
            <li key={payment.id}>{paymentLine(payment)}</li>
          ))}
          {cover.paystack ? (
            <li className="flex items-center gap-1.5">
              <Clock3 className="size-3.5" aria-hidden="true" />
              Paystack {cover.paystack.kind === 'card' ? 'card payment' : 'transfer'}{' '}
              {naira(cover.paystack.applied)} waiting · {minutesLeft(cover.paystack.expiresAt)} min
              left
            </li>
          ) : null}
          {short ? (
            <li className="text-am">
              {company.name} has{' '}
              {naira(dec(company.creditLeft).greaterThan(0) ? company.creditLeft : '0')} credit left
            </li>
          ) : null}
          {cover.unconfirmed.map((transfer) => (
            <li key={transfer.paymentId} className="flex flex-col items-start gap-1">
              <span className="text-am">
                Transfer {naira(transfer.amount)} not confirmed yet · doesn't count until a GM or
                finance confirms it
              </span>
              {onAskConfirm ? (
                <Button className="max-lg:h-11" onClick={() => onAskConfirm(transfer.paymentId)}>
                  Ask to confirm
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {waiting ? (
        <p role="status" className="text-bl">
          Waiting for {waiting.approverName.split(' ')[0]}…
        </p>
      ) : !ok && (onTakePayment || onPayLater) ? (
        <span className="flex flex-wrap gap-2">
          {onTakePayment ? (
            <Button variant="primary" className="w-fit max-lg:h-11" onClick={onTakePayment}>
              Take payment
            </Button>
          ) : null}
          {onPayLater ? (
            <Button className="w-fit max-lg:h-11" onClick={onPayLater}>
              {canPayLater ? 'Pay later and check in' : 'Ask for Pay later'}
            </Button>
          ) : null}
        </span>
      ) : null}
    </section>
  )
}
