// The payment lines shared by Take payment, the check-out sheet and the walk-in's Payment card
// (design #31 DlgPayment): a method pill per line from the hotel's methods, the amount, and what the
// method needs (tendered and change for cash, the rate and change in naira for foreign cash, the
// session reference for a transfer, the terminal and RRN for POS). Up to three lines.
import { dec, newId, type PaymentLineInput, type PaymentOptions, toAmount } from '@vento/shared'
import { Plus, X } from 'lucide-react'
import { useEffect } from 'react'
import { feeLines } from '@/components/paystack/format'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { cn } from '@/lib/cn'
import { useOnline } from '@/offline/connection'
import {
  clean,
  currencyOf,
  isPaystackLine,
  type Line,
  linesFigures,
  naira,
  rateLine,
  TENDER_LABELS,
  type TenderKey,
  tendersOf,
  withoutCard,
} from './format'

const LAST_KEY = 'vento.lastTender'

export function lastTender(): TenderKey | null {
  try {
    return (localStorage.getItem(LAST_KEY) as TenderKey | null) ?? null
  } catch {
    return null
  }
}

export function rememberTender(tender: TenderKey) {
  try {
    localStorage.setItem(LAST_KEY, tender)
  } catch {
    // Storage blocked: cash next time.
  }
}

export function newLine(options: PaymentOptions | undefined, amount: string, online = true): Line {
  // Offline there's no Card (Paystack needs a connection), even if it was used last.
  const tenders = options ? tendersOf(options, online) : []
  const last = lastTender()
  const tender = last && tenders.includes(last) ? last : (tenders[0] ?? 'cash')
  const terminal = options?.pos.terminals[0]?.id ?? ''
  return {
    id: newId(),
    tender,
    amount,
    reference: '',
    terminalId: terminal,
    tendered: '',
    sender: '',
    market: false,
    marketReason: '',
    manual: false,
  }
}

// The lines as payments.take wants them. A Card line is Paystack's and never goes to payments.take
// (nor into the offline outbox): callers move it to its fallback first (withoutCard).
export function toInput(lines: readonly Line[]): PaymentLineInput[] {
  return lines.map((line) => {
    if (line.tender === 'card') throw new Error('A card line is taken through Paystack')
    const currency = currencyOf(line.tender)
    const method = line.tender.startsWith('cash')
      ? 'cash'
      : (line.tender as 'bank_transfer' | 'pos_terminal')
    return {
      id: line.id,
      method,
      currency,
      amount: toAmount(clean(line.amount) || '0'),
      ...(method === 'pos_terminal'
        ? { posTerminalId: line.terminalId, reference: line.reference }
        : {}),
      ...(method === 'bank_transfer'
        ? { reference: line.reference, senderName: line.sender || undefined }
        : {}),
      ...(line.market ? { fxSource: 'market' as const, marketReason: line.marketReason } : {}),
    }
  })
}

// What's missing on a line, in the spec's words. A Paystack line needs only its amount.
export function lineProblem(line: Line, paystack = false): string | undefined {
  const amount = clean(line.amount)
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(amount) || dec(amount).lessThanOrEqualTo(0))
    return 'Enter an amount above ₦0.00.'
  if (paystack)
    return dec(amount).lessThan(100) ? 'Enter at least ₦100.00 for Paystack.' : undefined
  if (line.tender === 'pos_terminal') {
    if (!line.terminalId) return 'Pick a terminal.'
    if (!/^\d{12}$/.test(line.reference.replace(/\s/g, '')))
      return 'Enter the 12-digit RRN from the slip.'
  }
  if (line.tender === 'bank_transfer' && !/^[A-Za-z0-9\s-]{6,40}$/.test(line.reference.trim())) {
    return "Enter the transfer's session reference."
  }
  if (line.market && !line.marketReason.trim()) return 'Say why the market rate is used.'
  return undefined
}

type Props = {
  options: PaymentOptions
  balance: string
  lines: Line[]
  onChange: (lines: Line[]) => void
  problems: Record<string, string | undefined>
  disabled?: boolean
}

export function PaymentLines({
  options,
  balance,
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
  const figures = linesFigures(lines, options, balance)
  const put = (id: string, patch: Partial<Line>) =>
    onChange(lines.map((line) => (line.id === id ? { ...line, ...patch } : line)))
  return (
    <div className="flex flex-col gap-4">
      {lines.map((line, index) => {
        const f = figures[index]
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
                  put(line.id, { tender, reference: '', market: false })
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
                error={problems[line.id]}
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
                  label="Session reference"
                  hint="From the guest's transfer receipt or the bank alert"
                  autoComplete="off"
                  spellCheck={false}
                  value={line.reference}
                  disabled={disabled}
                  onChange={(event) => put(line.id, { reference: event.target.value })}
                />
              ) : null}
            </div>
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
                onClick={() => put(line.id, { manual: true })}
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
          onClick={() => onChange([...lines, newLine(options, '', online)])}
        >
          <Plus className="size-4" aria-hidden="true" />
          Add method
        </Button>
      ) : null}
    </div>
  )
}
