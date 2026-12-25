// The Paystack step (spec: "Payment request", flows A, B, D, E): the one-time account large, or the
// card QR, with the countdown, waiting until Paystack confirms. Used inside Take payment, the
// walk-in sheet and the folio's waiting card. It polls the request every 3 seconds while visible (a
// database read; the server's checks and Paystack's webhook do the confirming); Check now after 2
// minutes; Stop waiting asks first. Offline, the account stays on screen: the server records the
// payment regardless.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { clockAt, PAYSTACK_RULES, type PaymentRequestView } from '@vento/shared'
import { AlertTriangle, CheckCircle2, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { moneyKeys } from '@/lib/refresh'
import { useOnline } from '@/offline/connection'
import { copy } from './copy'
import { PaystackDemoBox } from './demo-box'
import {
  copiedDetails,
  countdown,
  naira,
  paidSummary,
  paidToast,
  spacedAccount,
  stateWords,
  waitingCardLine,
} from './format'

type Props = {
  request: PaymentRequestView
  // The folio's card is compact: one line and the actions; the sheet shows it all.
  compact?: boolean
  onDone?: () => void
  // Expired or stopped: a new account (or link) for the same amount, or another way to pay.
  onNew?: (request: PaymentRequestView) => void
  onOther?: () => void
  // Failed: brick 10's reference form with the amount kept.
  onReference?: () => void
}

export function PaystackRequestPanel(props: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const query = useQuery({
    ...orpc.paymentRequests.get.queryOptions({ input: { id: props.request.id } }),
    initialData: props.request,
    refetchInterval: (q) =>
      q.state.data?.status === 'waiting' ? PAYSTACK_RULES.pollSeconds * 1000 : false,
    refetchIntervalInBackground: false,
  })
  const request = query.data ?? props.request
  const [now, setNow] = useState(() => Date.now())
  const [stopping, setStopping] = useState(false)
  const [failure, setFailure] = useState<string>()
  const announced = useRef(props.request.status)
  useEffect(() => {
    if (request.status !== 'waiting') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [request.status])
  useEffect(() => {
    if (announced.current === request.status) return
    announced.current = request.status
    if (request.status === 'paid') {
      // One toast however many panels show this request (the sheet and the folio card).
      // Less than asked is a warning, not a success (bug report P1-1).
      const short = paidSummary(request).tone === 'short'
      toast[short ? 'warning' : 'success'](paidToast(request), {
        id: `paystack-paid-${request.id}`,
      })
      // The reservation's header and Deposits held too (lib/refresh.ts, fix brief D4).
      for (const key of moneyKeys()) void client.invalidateQueries({ queryKey: key })
    }
  }, [request, client])
  const put = (next: PaymentRequestView) =>
    client.setQueryData(
      orpc.paymentRequests.get.queryKey({ input: { id: props.request.id } }),
      next,
    )
  const stop = useMutation(orpc.paymentRequests.stop.mutationOptions())
  const check = useMutation(orpc.paymentRequests.check.mutationOptions())
  const run = async (action: () => Promise<PaymentRequestView>) => {
    setFailure(undefined)
    try {
      put(await action())
    } catch (error) {
      setFailure(problemMessage(error))
    }
  }
  const waiting = request.status === 'waiting'
  const until = clockAt(request.expiresAt, request.timeZone)
  const checkable = waiting && now >= new Date(request.checkFrom).getTime()

  if (props.compact) {
    return (
      <section
        aria-label="Paystack payment"
        className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3 shadow-card"
      >
        <p className="text-sm font-medium" aria-live="polite">
          {waiting ? waitingCardLine(request) : stateWords(request)}
        </p>
        {waiting && request.account ? (
          <p className="num text-sm text-text-2">
            {spacedAccount(request.account.number)} · {request.account.bank} · expires in{' '}
            {countdown(request.expiresAt, now)}
          </p>
        ) : null}
        {waiting ? actions() : null}
        {failure ? (
          <p role="alert" className="text-sm text-ro">
            {failure}
          </p>
        ) : null}
        {request.demo && waiting ? <PaystackDemoBox request={request} onChange={put} /> : null}
      </section>
    )
  }

  function actions() {
    if (stopping) {
      return (
        <div role="alert" className="flex flex-col gap-2 rounded-sm bg-am-bg px-3 py-2 text-am">
          <span className="text-sm">
            Stop waiting for {naira(request.gross)}?
            {request.kind === 'transfer'
              ? ` If the guest transfers before ${until}, it's still recorded on this folio.`
              : ''}
          </span>
          <span className="flex flex-wrap gap-2">
            <Button
              className="max-lg:h-11"
              loading={stop.isPending}
              onClick={() => {
                setStopping(false)
                void run(() => stop.mutateAsync({ id: request.id }))
              }}
            >
              Stop waiting
            </Button>
            <Button variant="ghost" className="max-lg:h-11" onClick={() => setStopping(false)}>
              Keep waiting
            </Button>
          </span>
        </div>
      )
    }
    return (
      <span className="flex flex-wrap gap-2">
        {checkable && online ? (
          <Button
            className="max-lg:h-11"
            loading={check.isPending}
            onClick={() => void run(() => check.mutateAsync({ id: request.id }))}
          >
            Check now
          </Button>
        ) : null}
        <Button
          variant="ghost"
          className="max-lg:h-11"
          disabled={!online}
          onClick={() => setStopping(true)}
        >
          Stop waiting
        </Button>
      </span>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {request.status === 'paid' ? (
        <PaidState request={request} />
      ) : waiting ? (
        request.kind === 'transfer' && request.account ? (
          <TransferAccount request={request} now={now} />
        ) : request.qrSvg && request.checkoutUrl ? (
          <CardQr request={request} now={now} />
        ) : (
          <span
            role="status"
            aria-label="Asking Paystack"
            className="h-40 animate-pulse rounded-sm bg-surface-2"
          />
        )
      ) : (
        <p
          role="alert"
          className={
            request.status === 'failed'
              ? 'rounded-sm bg-am-bg px-3 py-3 text-am'
              : 'rounded-sm bg-surface-2 px-3 py-3 text-text-2'
          }
        >
          {stateWords(request)}
        </p>
      )}
      {waiting ? (
        <p className="text-sm text-text-2" aria-live="polite">
          {online
            ? stateWords(request)
            : "You're offline. If the guest transfers, it's recorded when you're back."}
        </p>
      ) : null}
      {failure ? (
        <p role="alert" className="text-sm text-ro">
          {failure}
        </p>
      ) : null}
      {waiting ? actions() : null}
      {request.status === 'expired' || request.status === 'stopped' ? (
        <span className="flex flex-wrap gap-2">
          {props.onNew ? (
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={!online}
              onClick={() => props.onNew?.(request)}
            >
              {request.kind === 'card' ? 'Show a new QR' : 'Show a new account'}
            </Button>
          ) : null}
          {props.onOther ? (
            <Button className="max-lg:h-11" onClick={props.onOther}>
              Take another payment
            </Button>
          ) : null}
        </span>
      ) : null}
      {request.status === 'failed' && props.onReference ? (
        <Button variant="primary" className="self-start max-lg:h-11" onClick={props.onReference}>
          Record with reference
        </Button>
      ) : null}
      {request.demo && waiting ? <PaystackDemoBox request={request} onChange={put} /> : null}
    </div>
  )
}

function TransferAccount({ request, now }: { request: PaymentRequestView; now: number }) {
  const account = request.account
  if (!account) return null
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-surface-2 p-4">
      <p className="num text-xl font-semibold">Transfer exactly {naira(request.gross)}</p>
      <dl className="grid gap-3 sm:grid-cols-[auto_1fr] sm:gap-x-6">
        <dt className="text-sm text-text-2">Account number</dt>
        <dd className="flex items-center gap-2">
          <span className="num text-2xl font-semibold tracking-wide">
            {spacedAccount(account.number)}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Copy account number"
            onClick={() => void copy(account.number, 'Account number')}
          >
            <Copy className="size-4" aria-hidden="true" />
          </Button>
        </dd>
        <dt className="text-sm text-text-2">Bank</dt>
        <dd className="font-medium">{account.bank}</dd>
        <dt className="text-sm text-text-2">Account name</dt>
        <dd className="font-medium">{account.name}</dd>
      </dl>
      <p className="num text-sm text-text-2">
        For this payment only · expires in {countdown(request.expiresAt, now)}
      </p>
      <Button
        className="sticky bottom-0 self-start max-lg:h-11 max-lg:w-full"
        onClick={() => void copy(copiedDetails(request), 'Details')}
      >
        <Copy className="size-4" aria-hidden="true" />
        Copy details
      </Button>
    </div>
  )
}

function CardQr({ request, now }: { request: PaymentRequestView; now: number }) {
  const url = request.checkoutUrl ?? ''
  return (
    <div className="flex flex-col items-center gap-3 rounded-md border border-border bg-surface-2 p-4 text-center">
      <img
        src={`data:image/svg+xml;utf8,${encodeURIComponent(request.qrSvg ?? '')}`}
        alt={`QR code to pay ${naira(request.gross)} by card`}
        className="size-56 rounded-sm"
      />
      <p className="num font-semibold">
        Scan with your phone camera to pay {naira(request.gross)} by card
      </p>
      <p className="num text-sm text-text-2">Expires in {countdown(request.expiresAt, now)}</p>
      <Button className="max-lg:h-11" onClick={() => void copy(url, 'Link')}>
        <Copy className="size-4" aria-hidden="true" />
        Copy link
      </Button>
    </div>
  )
}

// Paid: green when Paystack got what was asked (or more), amber when the guest sent less, with what
// reached the folio, the gap to what was asked and what the stay still owes on separate lines.
function PaidState({ request }: { request: PaymentRequestView }) {
  const summary = paidSummary(request)
  const short = summary.tone === 'short'
  const Icon = short ? AlertTriangle : CheckCircle2
  return (
    <div
      role="status"
      className={
        short
          ? 'flex items-start gap-3 rounded-md bg-am-bg px-4 py-4 text-am'
          : 'flex items-start gap-3 rounded-md bg-em-bg px-4 py-4 text-em'
      }
    >
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <span className="flex flex-col gap-1">
        <span className="num text-lg font-semibold">{summary.headline}</span>
        {summary.lines.map((line) => (
          <span key={line} className="num text-sm">
            {line}
          </span>
        ))}
        {summary.tone === 'ok' && request.guestFee !== '0.00' ? (
          <span className="text-sm">
            Guest also paid the {naira(request.guestFee)} Paystack fee
          </span>
        ) : null}
      </span>
    </div>
  )
}
