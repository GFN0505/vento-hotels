// Take payment (design #31 DlgPayment, spec "Take payment"): up to three methods in one step, on the
// person's own open shift here; the button names what's taken ("Take ₦14,500.00 by POS"). Offline,
// cash, POS and transfers are kept on this device and sync later ("Will sync"); the server re-checks
// everything, with its own FX rate. With the company's Paystack (brick 11b), Bank transfer and Card
// show a one-time account or a QR instead, on a line of their own, and the dialog waits for
// Paystack to confirm; "Guest already transferred?" keeps brick 10's reference form.
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Decimal,
  dec,
  type FolioLetter,
  newId,
  type PaymentRequestView,
  type Taken,
  toAmount,
} from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { PaystackRequestPanel } from '@/components/paystack/request-panel'
import { usePaystackRequest } from '@/components/paystack/use-paystack-request'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { orpc } from '@/lib/api'
import { isConnectionProblem, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useMoneyRefresh } from '@/lib/refresh'
import { useOnline } from '@/offline/connection'
import { enqueue } from '@/offline/outbox'
import {
  afterWords,
  cardFallback,
  clean,
  dialogSubtitle,
  isPaystackLine,
  type Line,
  linesFigures,
  naira,
  takeLabel,
} from './format'
import { addsUpTo } from './line-model'
import { depositTakenWords, takenWords } from './methods'
import {
  firstProblem,
  type LineProblems,
  linesProblems,
  newLine,
  nextLine,
  PaymentLines,
  toInput,
  undecidedExcess,
} from './payment-lines'
import { printReceiptFor } from './use-print-receipt'

type Props = {
  stayId: string
  letter: FolioLetter
  propertyId: string
  businessDate: string
  // What this folio owes now (≤ 0 for a deposit or credit).
  balance: string
  // The first line's amount: the balance, or the deposit still due.
  suggested: string
  // Take deposit (fix brief D17): the deposit still due and what is left to pay on the whole stay,
  // so the dialog says "deposit due", not "settled", and what the stay owes after.
  deposit?: { due: string; stayLeft: string } | undefined
  // Round 2 N1: room nights still to post that `suggested` includes (what is due at check-out),
  // so the dialog says so wherever it shows the amount due.
  unpostedNights?: number | undefined
  // Where Open cashier shift comes back to once the shift is open (steps-to-cut 2).
  returnTo?: string | undefined
  title: string
  context: string
  onClose: () => void
  // Offline (taken null): what the queued cash and POS lines pay in naira (brick 13b's cover
  // offline counts them; a typed transfer doesn't).
  onTaken?: (taken: Taken | null, queuedNgn?: string) => void
}

export function TakePaymentDialog(props: Props) {
  const online = useOnline()
  const refresh = useMoneyRefresh()
  const me = useMe()
  const options = useQuery(
    orpc.payments.options.queryOptions({ input: { propertyId: props.propertyId } }),
  )
  const [lines, setLines] = useState<Line[]>([])
  const [problems, setProblems] = useState<Record<string, LineProblems | undefined>>({})
  const [failure, setFailure] = useState<string>()
  const key = useRef(newId())
  useEffect(() => {
    if (options.data && lines.length === 0) {
      setLines([
        newLine(
          options.data,
          dec(props.suggested).greaterThan(0) ? toAmount(props.suggested) : '',
          online,
        ),
      ])
    }
  }, [options.data, lines.length, props.suggested, online])
  const take = useMutation(orpc.payments.take.mutationOptions())
  const paystack = usePaystackRequest()
  const [request, setRequest] = useState<PaymentRequestView | null>(null)
  const paystackLines = lines.filter((line) => isPaystackLine(line, options.data, online))
  const viaPaystack = paystackLines.length > 0
  // What this payment is for: the stay still to pay for a deposit, else the balance or what is due
  // at check-out (the nights not posted yet), whichever is more. Over it asks first (fix brief D3).
  const target = props.deposit
    ? toAmount(dec(props.deposit.stayLeft))
    : toAmount(Decimal.max(dec(props.balance), dec(clean(props.suggested) || '0')))
  const figures = linesFigures(lines, options.data, props.balance, target)
  const paying = toAmount(figures.reduce((sum, f) => sum.plus(f.appliedNgn), dec('0')))
  // Round 2 N1: one amount due for the header, the first line, the overpayment note and the footer.
  const includesUnposted = !props.deposit && dec(target).greaterThan(props.balance)
  const after = toAmount(
    dec(props.deposit || includesUnposted ? target : props.balance).minus(paying),
  )
  const undecided = undecidedExcess(lines, figures, options.data, online)
  const shift = options.data?.shift

  const showPaystack = async (line: Line) => {
    const shown = await paystack.ask({
      stayId: props.stayId,
      letter: props.letter,
      kind: line.tender === 'card' ? 'card' : 'transfer',
      applied: toAmount(clean(line.amount)),
    })
    if (shown.request) setRequest(shown.request)
    // Paystack didn't answer: brick 10's form, the amount kept (a card goes to the POS terminal).
    else if (shown.fallback) {
      setLines((all) =>
        all.map((l) =>
          l.id === line.id
            ? { ...l, ...(l.tender === 'card' ? cardFallback(options.data) : {}), manual: true }
            : l,
        ),
      )
    }
  }

  const submit = async () => {
    // Every problem at once, each on its field (fix brief D2, D18).
    const found = linesProblems(lines, options.data, props.balance, target, online)
    setProblems(found)
    if (firstProblem(found) || !shift || take.isPending) return
    setFailure(undefined)
    const [only] = paystackLines
    if (only) {
      if (lines.length > 1) {
        setFailure('Take the other payments first, then show the account for the rest.')
        return
      }
      return showPaystack(only)
    }
    // Never a card line into payments.take or the offline outbox.
    if (lines.some((line) => line.tender === 'card')) {
      setFailure(
        'Card needs Paystack and a connection. Take it on the POS terminal or by transfer.',
      )
      return
    }
    const input = {
      idempotencyKey: key.current,
      stayId: props.stayId,
      letter: props.letter,
      lines: toInput(lines, figures),
      occurredAt: new Date().toISOString(),
      businessDate: props.businessDate,
    }
    const label = takeLabel(lines, figures).replace(/^Take /, '')
    const queue = async () => {
      await enqueue({
        kind: 'payments.take',
        input,
        memberId: me.data?.member.id ?? '',
        shiftId: shift.id,
        propertyId: props.propertyId,
        label: `${label} · ${props.context}`,
      })
      toast(`${label} taken · Will sync`)
      const counted = figures.filter((_, i) => lines[i]?.tender !== 'bank_transfer')
      props.onTaken?.(null, toAmount(counted.reduce((sum, f) => sum.plus(f.appliedNgn), dec('0'))))
      props.onClose()
    }
    if (!online) return queue()
    try {
      const taken = await take.mutateAsync(input)
      key.current = newId()
      // Fix brief D4: the reservation's header and deposit card too, not only the folio.
      void refresh()
      // Each method with its own amount, as the folio postings show it (bug report P1-4); a deposit
      // says what of it is still due (P3-2). Print receipt prints them as one receipt (P3-9).
      const paymentIds = taken.payments.map((p) => p.id)
      toast.success(
        props.deposit
          ? depositTakenWords(taken.payments, props.deposit.due)
          : takenWords(taken.payments),
        paymentIds.length
          ? {
              duration: 10_000,
              action: { label: 'Print receipt', onClick: () => void printReceiptFor(paymentIds) },
            }
          : {},
      )
      for (const note of taken.notes) toast(note)
      props.onTaken?.(taken)
      props.onClose()
    } catch (error) {
      if (isConnectionProblem(error as { status?: number })) return queue()
      setFailure(problemMessage(error))
    }
  }

  if (request) {
    return (
      <Dialog
        open
        onClose={props.onClose}
        title={props.title}
        description={`${props.context} · Paystack ${request.kind === 'card' ? 'card' : 'transfer'}`}
        className="max-w-[560px]"
        footer={
          <Button variant="primary" className="max-lg:h-11" onClick={props.onClose}>
            Done
          </Button>
        }
      >
        <PaystackRequestPanel
          request={request}
          onNew={(ended) => {
            setRequest(null)
            void paystack
              .ask({
                stayId: props.stayId,
                letter: props.letter,
                // The desk asks for a transfer or a card (a site checkout never shows here).
                kind: ended.kind === 'transfer' ? 'transfer' : 'card',
                applied: ended.applied,
              })
              .then((shown) => shown.request && setRequest(shown.request))
          }}
          onOther={() => setRequest(null)}
          onReference={() => {
            setRequest(null)
            setLines((all) =>
              all.map((l) => ({
                ...l,
                ...(l.tender === 'card' ? cardFallback(options.data) : {}),
                manual: true,
              })),
            )
          }}
        />
      </Dialog>
    )
  }

  const shownFailure = failure ?? paystack.failure
  const [first] = paystackLines
  const buttonLabel = first ? (first.tender === 'card' ? 'Show QR' : 'Show account') : null

  return (
    <Dialog
      open
      onClose={props.onClose}
      title={props.title}
      description={`${props.context} · ${dialogSubtitle(props.balance, target, props.deposit, props.unpostedNights)}`}
      className="max-w-[640px]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="num text-sm text-text-2">
            Paying {naira(paying)} ·{' '}
            {afterWords(after, Boolean(props.deposit), includesUnposted, undecided)}
          </span>
          <span className="flex gap-2">
            <Button className="max-lg:h-11" onClick={props.onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="max-lg:h-11"
              loading={take.isPending || paystack.pending}
              disabled={!shift || lines.length === 0}
              onClick={() => void submit()}
            >
              {buttonLabel ?? takeLabel(lines, figures)}
            </Button>
          </span>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        onKeyDown={(event) => {
          if (event.shiftKey && event.key === 'A' && lines.length < 3 && options.data) {
            event.preventDefault()
            setLines([
              ...lines,
              nextLine(lines, options.data, addsUpTo(props.deposit, target), online),
            ])
          }
        }}
      >
        {shownFailure ? (
          <p
            role="alert"
            className={
              paystack.fallback
                ? 'rounded-sm bg-am-bg px-3 py-2 text-sm text-am'
                : 'rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro'
            }
          >
            {shownFailure}
          </p>
        ) : null}
        {!online ? (
          <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
            Offline. This payment saves on this computer and syncs later.
          </p>
        ) : null}
        {options.isPending ? (
          <span
            role="status"
            aria-label="Loading payment methods"
            className="h-32 animate-pulse rounded-sm bg-surface-2"
          />
        ) : options.isError || !options.data ? (
          <p role="alert" className="text-ro">
            {problemMessage(options.error)}
          </p>
        ) : !shift ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-2 rounded-sm bg-am-bg px-3 py-3 text-am"
          >
            <span>
              {options.data.shiftElsewhere
                ? `Your shift ${options.data.shiftElsewhere.number} is open at ${options.data.shiftElsewhere.hotelName}. Payments here need a shift here.`
                : 'Open a shift to take payments.'}
            </span>
            {options.data.shiftElsewhere ? null : (
              <Link
                to="/cash"
                search={{ back: props.returnTo ?? currentPath() }}
                className="inline-flex h-11 items-center rounded-sm border border-border-strong bg-surface px-3 font-medium text-text hover:bg-surface-2 lg:h-8"
              >
                Open cashier shift
              </Link>
            )}
          </div>
        ) : (
          <>
            <PaymentLines
              options={options.data}
              balance={props.balance}
              target={target}
              fillTo={addsUpTo(props.deposit, target)}
              lines={lines}
              onChange={setLines}
              problems={problems}
            />
            <p className="text-sm text-text-3">
              {viaPaystack
                ? `Asked on your shift ${shift.number} · ${shift.drawerName}. Recorded when Paystack confirms the money arrived.`
                : `On your shift ${shift.number} · ${shift.drawerName}. Saved to the audit trail with your name and device.`}
            </p>
          </>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

// Where this page is now, to come back to after opening a shift.
const currentPath = () => `${window.location.pathname}${window.location.search}`
