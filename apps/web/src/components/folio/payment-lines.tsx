// The payment lines shared by Take payment, the check-out sheet and the walk-in's Payment card
// (design #31 DlgPayment): a method pill per line from the hotel's methods, the amount, and what the
// method needs (tendered and change for cash, the rate and change in naira for foreign cash, the
// session reference for a transfer, the terminal and RRN for POS). Up to three lines.
import { dec, type PaymentOptions } from '@vento/shared'
import { Plus, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { feeLines } from '@/components/paystack/format'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { cn } from '@/lib/cn'
import { useOnline } from '@/offline/connection'
import {
  amountFor,
  clean,
  currencyOf,
  farAbove,
  isPaystackLine,
  type Line,
  type LineFigures,
  leftFor,
  linesFigures,
  naira,
  rateLine,
  TENDER_LABELS,
  type TenderKey,
  tenderShown,
  tendersOf,
  withoutCard,
} from './format'
import { type LineProblems, nextLine, rememberTender } from './line-model'

export {
  firstProblem,
  type LineField,
  type LineProblems,
  lastTender,
  lineProblems,
  linesProblems,
  newLine,
  nextLine,
  rememberTender,
  toInput,
  undecidedExcess,
} from './line-model'

type Props = {
  options: PaymentOptions
  balance: string
  // What the payment is for when it isn't the balance (the stay still to pay; a deposit's stay).
  target?: string | undefined
  // What Add method fills in toward (a deposit's still due); the target when not given.
  fillTo?: string | undefined
  lines: Line[]
  onChange: (lines: Line[]) => void
  problems: Record<string, LineProblems | undefined>
  disabled?: boolean
}

export function PaymentLines({
  options,
  balance,
  target = balance,
  fillTo = target,
  lines,
  onChange,
  problems,
  disabled = false,
}: Props) {
  const online = useOnline()
  const tenders = tendersOf(options, online)
  // Going offline moves a Card line to the POS terminal (or a transfer with its reference).
  useEffect(() => {
    if (!online && lines.some((line) => line.tender === 'card')) {
      onChange(withoutCard(lines, options))
    }
  }, [online, lines, options, onChange])
  const figures = linesFigures(lines, options, balance, target)
  // "Guest already transferred?" swaps the Paystack account for the reference field, and the
  // button that had focus goes away: focus lands on Session reference (bug report P1-3).
  const focusReference = useRef<string | null>(null)
  const put = (id: string, patch: Partial<Line>) =>
    onChange(lines.map((line) => (line.id === id ? { ...line, ...patch } : line)))
  // Fix brief D1: another currency converts what is owed at the day's rate, never keeps the figure.
  const switchTender = (line: Line, tender: TenderKey) => {
    const converts = currencyOf(tender) !== currencyOf(line.tender)
    put(line.id, {
      tender,
      reference: '',
      market: false,
      ...(converts
        ? {
            amount: amountFor(tender, leftFor(lines, options, target, line.id), options),
            tendered: '',
          }
        : {}),
    })
  }
  return (
    <div className="flex flex-col gap-4">
      {lines.map((line, index) => {
        const f = figures[index]
        const problem = problems[line.id] ?? {}
        const currency = currencyOf(line.tender)
        const fx = options.fx.find((x) => x.currency === currency)
        const transferAccount = options.transfer.accounts.find((a) => a.currency === 'NGN')
        const paystack = isPaystackLine(line, options, online) ? options.paystack : null
        const fee = paystack
          ? feeLines(paystack, clean(line.amount), line.tender === 'card' ? 'card' : 'transfer')
          : null
        return (
          <div
            key={line.id}
            className={cn(
              'flex flex-col gap-3',
              lines.length > 1 && 'rounded-sm bg-surface-2 p-3 ring-1 ring-border',
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <Segmented
                label={lines.length > 1 ? `Method ${index + 1}` : 'Method'}
                value={line.tender}
                disabled={disabled}
                options={tenders.map((t) => ({ value: t, label: TENDER_LABELS[t] }))}
                onChange={(tender) => {
                  rememberTender(tender)
                  switchTender(line, tender)
                }}
              />
              {lines.length > 1 ? (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove method ${index + 1}`}
                  onClick={() => onChange(lines.filter((l) => l.id !== line.id))}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={
                  currency === 'NGN'
                    ? 'Amount'
                    : `Amount in ${currency === 'USD' ? 'US$' : currency}`
                }
                prefix={
                  currency === 'NGN'
                    ? '₦'
                    : currency === 'USD'
                      ? '$'
                      : currency === 'GBP'
                        ? '£'
                        : '€'
                }
                inputMode="decimal"
                autoComplete="off"
                value={line.amount}
                disabled={disabled}
                error={problem.amount}
                onChange={(event) => put(line.id, { amount: event.target.value })}
              />
              {line.tender === 'cash' ? (
                <Field
                  label="Tendered"
                  hint={
                    f && dec(f.changeNgn).greaterThan(0)
                      ? `Change to give ${naira(f.changeNgn)}`
                      : 'Optional: what the guest handed over'
                  }
                  prefix="₦"
                  inputMode="decimal"
                  autoComplete="off"
                  value={line.tendered}
                  disabled={disabled}
                  error={problem.tendered}
                  onChange={(event) => put(line.id, { tendered: event.target.value })}
                />
              ) : null}
              {line.tender === 'pos_terminal' ? (
                <Field
                  label="RRN"
                  hint="12 digits, on the slip"
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck={false}
                  value={line.reference}
                  disabled={disabled}
                  error={problem.reference}
                  onChange={(event) => put(line.id, { reference: event.target.value })}
                />
              ) : null}
              {paystack ? (
                <div className="flex flex-col justify-end gap-0.5 pb-1 text-sm" aria-live="polite">
                  {fee ? (
                    <>
                      <span className="text-text-2">{fee.fee}</span>
                      <span className="num font-semibold">{fee.pays}</span>
                    </>
                  ) : (
                    <span className="text-text-3">
                      Paystack adds its fee; the guest sees the total first.
                    </span>
                  )}
                </div>
              ) : null}
              {line.tender === 'bank_transfer' && !paystack ? (
                <Field
                  ref={(node) => {
                    if (node && focusReference.current === line.id) {
                      focusReference.current = null
                      node.focus()
                    }
                  }}
                  label="Session reference"
                  hint="From the guest's transfer receipt or the bank alert"
                  autoComplete="off"
                  spellCheck={false}
                  value={line.reference}
                  disabled={disabled}
                  error={problem.reference}
                  onChange={(event) => put(line.id, { reference: event.target.value })}
                />
              ) : null}
            </div>
            {f && !paystack ? (
              <OverNote
                line={line}
                figures={f}
                disabled={disabled}
                onPut={(patch) => put(line.id, patch)}
              />
            ) : null}
            {line.tender === 'pos_terminal' && options.pos.terminals.length > 1 ? (
              <Segmented
                label="Terminal"
                value={line.terminalId}
                disabled={disabled}
                options={options.pos.terminals.map((t) => ({ value: t.id, label: t.label }))}
                onChange={(terminalId) => put(line.id, { terminalId })}
              />
            ) : line.tender === 'pos_terminal' ? (
              <p className="text-sm text-text-2">Terminal {options.pos.terminals[0]?.label}</p>
            ) : null}
            {paystack && line.tender === 'bank_transfer' ? (
              <button
                type="button"
                className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
                disabled={disabled}
                onClick={() => {
                  focusReference.current = line.id
                  put(line.id, { manual: true })
                }}
              >
                Guest already transferred to {transferAccount?.label ?? 'the hotel'}? Record it with
                the reference
              </button>
            ) : null}
            {line.tender === 'bank_transfer' && !paystack ? (
              <>
                {line.manual && options.paystack && online && !options.paystack.blocked ? (
                  <button
                    type="button"
                    className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
                    disabled={disabled}
                    onClick={() => put(line.id, { manual: false, reference: '' })}
                  >
                    Show a Paystack account instead
                  </button>
                ) : null}
                {options.paystack && !online ? (
                  <p role="status" className="text-sm text-am">
                    Paystack needs a connection. Record the transfer with its reference.
                  </p>
                ) : null}
                <Field
                  label="Sender name"
                  hint="Optional: helps match the bank line later"
                  autoComplete="off"
                  value={line.sender}
                  disabled={disabled}
                  onChange={(event) => put(line.id, { sender: event.target.value })}
                />
                <p className="text-sm text-text-2">
                  {transferAccount
                    ? `Paid into ${transferAccount.label}`
                    : 'No guest transfer account is set for this hotel.'}{' '}
                  · Not confirmed until a manager checks the bank
                </p>
              </>
            ) : null}
            {currency !== 'NGN' ? (
              fx?.cbn ? (
                <div className="flex flex-col gap-2">
                  {fx.market ? (
                    <Segmented
                      label="Rate"
                      value={line.market ? 'market' : 'cbn'}
                      disabled={disabled}
                      options={[
                        { value: 'cbn', label: `CBN official ₦${fx.cbn.rate}` },
                        { value: 'market', label: `Market ₦${fx.market.rate} · reason needed` },
                      ]}
                      onChange={(v) => put(line.id, { market: v === 'market' })}
                    />
                  ) : null}
                  {line.market ? (
                    <Field
                      label="Why the market rate"
                      value={line.marketReason}
                      disabled={disabled}
                      error={problem.marketReason}
                      onChange={(event) => put(line.id, { marketReason: event.target.value })}
                    />
                  ) : null}
                  {f?.rate ? (
                    <p
                      className={cn('num text-sm', fx.cbn.ageDays > 1 ? 'text-am' : 'text-text-2')}
                    >
                      {rateLine(f.worthNgn, f.rate, line.market)}
                      {fx.cbn.ageDays > 1 ? ` · Rate is from ${fx.cbn.date}` : ''}
                      {dec(f.changeNgn).greaterThan(0)
                        ? ` · Change to give ${naira(f.changeNgn)}`
                        : ''}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p role="alert" className="text-sm text-am">
                  There's no {currency === 'USD' ? 'US$' : currency} rate yet. Ask your GM to enter
                  today's FX rates.
                </p>
              )
            ) : null}
          </div>
        )
      })}
      {lines.length < 3 ? (
        <Button
          variant="ghost"
          className="self-start max-lg:h-11"
          disabled={disabled}
          aria-keyshortcuts="Shift+A"
          onClick={() => onChange([...lines, nextLine(lines, options, fillTo, online)])}
        >
          <Plus className="size-4" aria-hidden="true" />
          Add method
        </Button>
      ) : null}
    </div>
  )
}

// Fix brief D3 and D1: a payment over what is due says so, and the person picks: the extra back as
// change or kept as credit on the folio. Round 2 N1: the same for cash in every currency, against
// the same amount due, with nothing picked until the person picks (never credit by accident).
// Nothing owed at all (an advance for extras) only says where the money goes.
function OverNote({
  line,
  figures,
  disabled,
  onPut,
}: {
  line: Line
  figures: LineFigures
  disabled: boolean
  onPut: (patch: Partial<Line>) => void
}) {
  const excess = figures.excessNgn
  const owed = figures.owedNgn
  const cash = line.tender.startsWith('cash')
  const foreign = currencyOf(line.tender) !== 'NGN'
  // Foreign cash given back as change: said, with the other choice one tap away.
  if (foreign && line.change && line.change === figures.changeNgn) {
    return (
      <div role="status" className="flex flex-col gap-2 rounded-sm bg-surface-2 px-3 py-2 text-sm">
        <span className="num">
          {naira(figures.changeNgn)} over the {naira(owed)} due goes back as change.
        </span>
        <Button
          size="sm"
          variant="ghost"
          className="self-start max-lg:h-11"
          disabled={disabled}
          onClick={() => onPut({ change: undefined, bigChange: undefined, credit: line.change })}
        >
          Keep {naira(figures.changeNgn)} as credit instead
        </Button>
      </div>
    )
  }
  if (dec(excess).greaterThan(0)) {
    const kept = line.credit === excess
    const giveChange = foreign
      ? { change: excess, bigChange: excess, credit: undefined }
      : { tendered: clean(line.amount), amount: owed, credit: undefined }
    return (
      <div
        role="status"
        className="flex flex-col gap-2 rounded-sm bg-am-bg px-3 py-2 text-sm text-am"
      >
        <span className="num">
          {kept
            ? `${naira(excess)} more than the ${naira(owed)} due stays as credit on the folio.`
            : `${tenderShown(line)} is ${naira(excess)} more than the ${naira(owed)} due.`}
        </span>
        <span className="flex flex-wrap gap-2">
          {cash && !kept ? (
            <Button
              size="sm"
              className="max-lg:h-11"
              disabled={disabled}
              onClick={() => onPut(giveChange)}
            >
              Give {naira(excess)} change
            </Button>
          ) : null}
          {kept ? (
            <Button
              size="sm"
              variant="ghost"
              className="max-lg:h-11"
              disabled={disabled}
              onClick={() => onPut({ credit: undefined })}
            >
              Don't keep as credit
            </Button>
          ) : (
            <Button
              size="sm"
              className="max-lg:h-11"
              disabled={disabled}
              onClick={() => onPut({ credit: excess })}
            >
              Keep {naira(excess)} as credit
            </Button>
          )}
        </span>
      </div>
    )
  }
  if (farAbove(figures)) {
    const confirmed = line.bigChange === figures.changeNgn
    return (
      <div
        role="status"
        className="flex flex-col gap-2 rounded-sm bg-am-bg px-3 py-2 text-sm text-am"
      >
        <span className="num">
          {tenderShown(line)} is about {naira(figures.worthNgn)}, far more than the {naira(owed)}{' '}
          owed. {confirmed ? `You give ${naira(figures.changeNgn)} change.` : 'Check the amount.'}
        </span>
        {confirmed ? null : (
          <Button
            size="sm"
            className="self-start max-lg:h-11"
            disabled={disabled}
            onClick={() => onPut({ bigChange: figures.changeNgn })}
          >
            Give {naira(figures.changeNgn)} change
          </Button>
        )}
      </div>
    )
  }
  if (!dec(owed).greaterThan(0) && dec(figures.appliedNgn).greaterThan(0)) {
    return (
      <p className="num text-sm text-text-2">
        Nothing is owed yet. {naira(figures.appliedNgn)} stays as credit on the folio.
      </p>
    )
  }
  return null
}
