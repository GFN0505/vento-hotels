// Words and figures for folios, payments and check-out, as the spec's UI copy writes them. Pure, so
// they are tested without a browser; amounts through @vento/shared's decimal helpers.
import {
  type Decimal,
  dec,
  type FxCurrency,
  foreignToCover,
  formatFxRate,
  formatMoney,
  formatRateDate,
  type PaymentOptions,
  type PaymentView,
  tenderAmount,
  toAmount,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// The tender a payment line can be: naira cash, foreign cash, a transfer or POS.
// 'card' is Paystack's card link (brick 11b), offered only when the company has Paystack.
export type TenderKey = 'cash' | `cash_${FxCurrency}` | 'bank_transfer' | 'pos_terminal' | 'card'

export const TENDER_LABELS: Record<TenderKey, string> = {
  cash: 'Cash ₦',
  cash_USD: 'Cash US$',
  cash_GBP: 'Cash £',
  cash_EUR: 'Cash €',
  bank_transfer: 'Bank transfer',
  pos_terminal: 'POS terminal',
  card: 'Card',
}

const SHORT: Record<TenderKey, string> = {
  cash: 'cash',
  cash_USD: 'US$ cash',
  cash_GBP: '£ cash',
  cash_EUR: '€ cash',
  bank_transfer: 'transfer',
  pos_terminal: 'POS',
  card: 'card',
}

export function tendersOf(options: PaymentOptions, online = true): TenderKey[] {
  const keys: TenderKey[] = []
  if (options.cash.on) {
    keys.push('cash')
    for (const currency of options.cash.foreign) keys.push(`cash_${currency}`)
  }
  if (options.transfer.on) keys.push('bank_transfer')
  // Card through Paystack sits beside the POS terminal, which stays for guests who tap a card.
  if (paystackUsable(options, online)) keys.push('card')
  if (options.pos.on && options.pos.terminals.length) keys.push('pos_terminal')
  return keys
}

// Paystack is offered: the company is connected, it's allowed here, and the desk is online.
export const paystackUsable = (options: PaymentOptions | undefined, online: boolean) =>
  Boolean(online && options?.paystack && !options.paystack.blocked)

// Where a Card line goes when Paystack can't take it (offline, or Paystack not answering): the POS
// terminal when the hotel has one, else a bank transfer with its reference, else cash.
export function cardFallback(options: PaymentOptions | undefined): Pick<Line, 'tender' | 'manual'> {
  if (options?.pos.on && options.pos.terminals.length)
    return { tender: 'pos_terminal', manual: true }
  if (options?.transfer.on) return { tender: 'bank_transfer', manual: true }
  return { tender: 'cash', manual: true }
}

// Lines with any Card line moved to its fallback: what the desk keeps once it goes offline.
export function withoutCard<T extends Pick<Line, 'tender' | 'manual'>>(
  lines: readonly T[],
  options: PaymentOptions | undefined,
): T[] {
  return lines.map((line) =>
    line.tender === 'card' ? { ...line, ...cardFallback(options), reference: '' } : line,
  )
}

// A line Paystack takes: Card, or Bank transfer unless the guest already transferred the old way.
export const isPaystackLine = (
  line: Pick<Line, 'tender' | 'manual'>,
  options: PaymentOptions | undefined,
  online: boolean,
) =>
  paystackUsable(options, online) &&
  (line.tender === 'card' || (line.tender === 'bank_transfer' && !line.manual))

export const currencyOf = (key: TenderKey): 'NGN' | FxCurrency =>
  key.startsWith('cash_') ? (key.slice(5) as FxCurrency) : 'NGN'

export type Line = {
  id: string
  tender: TenderKey
  amount: string
  reference: string
  terminalId: string
  tendered: string
  sender: string
  market: boolean
  marketReason: string
  // A bank transfer the guest already made to the hotel's account: brick 10's reference form.
  manual?: boolean
  // Fix brief D3: the extra over what is owed the person chose to keep as credit, and the change
  // in naira they chose to give for foreign cash far above it. Each holds the amount it was given
  // for, so a changed amount asks again.
  credit?: string | undefined
  bigChange?: string | undefined
  // Round 2 N1: for foreign cash, the extra over what is due the person chose to give back as change
  // (naira cash does it with Tendered). Held with its amount, like `credit`.
  change?: string | undefined
}

const isAmount = (value: string) => /^\d{1,12}(\.\d{1,2})?$/.test(value.replace(/,/g, '').trim())
export const clean = (value: string) => value.replace(/,/g, '').trim()

export type LineFigures = {
  // What it pays on the folio in naira.
  appliedNgn: string
  // Change the drawer gives back in naira.
  changeNgn: string
  rate: { rate: string; date: string; currency: FxCurrency } | null
  worthNgn: string
  // What was still owed before this line (of what this payment is for), and what it pays over
  // that: credit on the folio unless the person keeps it on purpose (fix brief D3).
  owedNgn: string
  excessNgn: string
}

// What a line pays on the folio in naira, the change the drawer gives back in naira, and what goes
// over what is due. `owedBalance` is the folio's balance left; `owedTarget` is what this payment is
// for (the amount due: the balance, or with nights still to post what is due at check-out; for a
// deposit, the stay still to pay). Round 2 N1: every currency measures against the amount due, and
// cash over it in any currency asks the same: Give change or Keep as credit.
export function lineFigures(
  line: Line,
  options: PaymentOptions | undefined,
  owedBalance: string,
  owedTarget: string = owedBalance,
): LineFigures {
  const amount = isAmount(line.amount) ? clean(line.amount) : '0'
  const currency = currencyOf(line.tender)
  const target = dec(owedTarget)
  const over = (applied: string) =>
    target.greaterThan(0) && dec(applied).greaterThan(target)
      ? toAmount(dec(applied).minus(target))
      : '0.00'
  if (currency === 'NGN') {
    const tendered = line.tender === 'cash' && isAmount(line.tendered) ? clean(line.tendered) : null
    // Cash handed over above what is owed is change, not credit (fix brief D3).
    const applied =
      tendered && target.greaterThan(0) && dec(amount).greaterThan(target)
        ? toAmount(target)
        : toAmount(amount)
    const change =
      tendered && dec(tendered).greaterThan(applied)
        ? toAmount(dec(tendered).minus(applied))
        : '0.00'
    return {
      appliedNgn: applied,
      changeNgn: change,
      rate: null,
      worthNgn: toAmount(amount),
      owedNgn: toAmount(target),
      excessNgn: over(applied),
    }
  }
  const fx = options?.fx.find((f) => f.currency === currency)
  const rate = line.market && fx?.market ? fx.market : fx?.cbn
  if (!rate) {
    return {
      appliedNgn: '0.00',
      changeNgn: '0.00',
      rate: null,
      worthNgn: '0.00',
      owedNgn: toAmount(target),
      excessNgn: '0.00',
    }
  }
  const worth = dec(toAmount(dec(amount).times(rate.rate)))
  const extra = worth.minus(target)
  const figures = (applied: Decimal, change: Decimal, excess: Decimal): LineFigures => ({
    appliedNgn: toAmount(applied),
    changeNgn: toAmount(change),
    rate: { ...rate, currency },
    worthNgn: toAmount(worth),
    owedNgn: toAmount(target),
    excessNgn: toAmount(excess),
  })
  const zero = dec('0')
  // Nothing due (a deposit or an advance), or no more than is due: it all goes on the folio.
  if (!target.greaterThan(0) || !extra.greaterThan(0)) return figures(worth, zero, zero)
  // Under one whole note's worth over: the rounding up to a whole note in foreignToCover (bug
  // report P3-1), given back as change in naira without asking.
  if (extra.lessThan(dec(rate.rate))) return figures(target, extra, zero)
  if (line.change === toAmount(extra)) return figures(target, extra, zero)
  // Kept as credit, or not chosen yet (asked, like naira): all of it, with the extra flagged.
  return figures(worth, zero, extra)
}

// The lines in order, each against what is still owed after the ones before it. `target` is what
// the payment is for when it isn't the folio's balance (the stay still to pay, a deposit's stay).
export function linesFigures(
  lines: readonly Line[],
  options: PaymentOptions | undefined,
  balance: string,
  target: string = balance,
): LineFigures[] {
  let owed = dec(balance)
  let left = dec(target)
  return lines.map((line) => {
    const figures = lineFigures(line, options, toAmount(owed), toAmount(left))
    owed = owed.minus(figures.appliedNgn)
    left = left.minus(figures.appliedNgn)
    return figures
  })
}

// What the other lines leave owed for one line: what a new line, or a line switched to another
// currency, starts with (fix brief D1, steps-to-cut 4). Never below zero.
export function leftFor(
  lines: readonly Line[],
  options: PaymentOptions | undefined,
  target: string,
  lineId?: string,
): string {
  const others = lines.filter((line) => line.id !== lineId)
  const paid = linesFigures(others, options, target).reduce(
    (sum, f) => sum.plus(f.appliedNgn),
    dec('0'),
  )
  const left = dec(target).minus(paid)
  return left.greaterThan(0) ? toAmount(left) : '0.00'
}

// The amount a line shows for what is owed, in its own currency: naira as it is, foreign cash at
// the day's rate rounded up to a whole note (foreignToCover, bug report P3-1). Blank when nothing is owed or there's no
// rate to convert at, never the naira figure relabelled.
export function amountFor(
  tender: TenderKey,
  owedNgn: string,
  options: PaymentOptions | undefined,
): string {
  if (!dec(owedNgn).greaterThan(0)) return ''
  const currency = currencyOf(tender)
  if (currency === 'NGN') return toAmount(owedNgn)
  const rate = options?.fx.find((f) => f.currency === currency)?.cbn?.rate
  return rate ? (foreignToCover({ owedNgn, rate }) ?? '') : ''
}

// What a line's amount reads as in its own currency: "₦200,000.00", "$140,000.00".
export const tenderShown = (line: Pick<Line, 'tender' | 'amount'>) =>
  tenderAmount(
    isAmount(line.amount) ? toAmount(clean(line.amount)) : '0.00',
    currencyOf(line.tender),
  )

// Change in naira far above what is owed: the guest would get back more than they pay. Asked once
// (fix brief D1: $140,000 typed for ₦140,000).
export const farAbove = (f: Pick<LineFigures, 'changeNgn' | 'owedNgn'>) =>
  dec(f.owedNgn).greaterThan(0) && dec(f.changeNgn).greaterThan(f.owedNgn)

// "Take ₦14,500.00 by POS", "Take $10.00 · give ₦1,700.00 change", "Take $40.00 + ₦27,687.50"
export function takeLabel(lines: readonly Line[], figures: readonly LineFigures[]) {
  const valid = lines.flatMap((line, index) =>
    isAmount(line.amount) && dec(clean(line.amount)).greaterThan(0)
      ? [{ line, figures: figures[index] }]
      : [],
  )
  if (valid.length === 0) return 'Take payment'
  // Naira shows what goes on the folio (cash over the balance with tendered is change).
  const shown = valid.map(({ line, figures: f }) => {
    const currency = currencyOf(line.tender)
    return currency === 'NGN'
      ? naira(f?.appliedNgn ?? toAmount(clean(line.amount)))
      : tenderAmount(toAmount(clean(line.amount)), currency)
  })
  const change = figures.reduce((sum, f) => sum.plus(f.changeNgn), dec('0'))
  const [only] = valid
  if (valid.length === 1 && only) {
    if (change.greaterThan(0)) return `Take ${shown[0]} · give ${naira(toAmount(change))} change`
    return `Take ${shown[0]} by ${SHORT[only.line.tender]}`
  }
  return `Take ${shown.join(' + ')}`
}

// "≈ ₦16,200.00 at ₦1,620/$, CBN, 25 Nov 2026"
export function rateLine(
  worthNgn: string,
  rate: { rate: string; date: string; currency: FxCurrency },
  market: boolean,
) {
  const symbol = rate.currency === 'USD' ? '$' : rate.currency === 'GBP' ? '£' : '€'
  return `≈ ${naira(worthNgn)} at ₦${formatFxRate(rate.rate)}/${symbol}, ${market ? 'Market' : 'CBN'}, ${formatRateDate(rate.date)}`
}

// "Payment · POS terminal · Moniepoint · Desk 1 · RRN 412038877195 · Chiamaka Eze · shift 1"
// A city ledger settlement (brick 12): "Payment · City ledger · Acme Energy Ltd · Invoice KHL-000119".
export function paymentLine(payment: PaymentView): string {
  if (payment.method === 'city_ledger') {
    return [
      'Payment · City ledger',
      payment.invoice?.accountName,
      payment.invoice ? `Invoice ${payment.invoice.number}` : null,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  // Brick 17: a deposit paid on the old system, imported with its booking.
  if (payment.method === 'brought_forward') {
    const out = payment.direction === 'out' ? 'Reversed' : 'Deposit brought forward'
    return [out, payment.reference ? `Ref ${payment.reference}` : null, payment.byName]
      .filter(Boolean)
      .join(' · ')
  }
  const how =
    payment.method === 'cash'
      ? payment.currency === 'NGN'
        ? 'Cash'
        : `Cash ${tenderAmount(payment.amount, payment.currency)}`
      : payment.method === 'pos_terminal'
        ? `POS terminal · ${payment.terminalLabel ?? ''}${payment.reference ? ` · RRN ${payment.reference}` : ''}`
        : payment.paystack
          ? payment.paystack.words
          : `Transfer${payment.reference ? ` · Ref ${payment.reference}` : ''}`
  const out = payment.direction === 'out' ? 'Refund' : 'Payment'
  return [
    `${out} · ${how}`,
    payment.byName,
    payment.shiftNumber ? `shift ${payment.shiftNumber}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

// The muted line under foreign cash: "$10.00 · ≈ ₦16,200.00 at ₦1,620/$, CBN, 25 Nov 2026".
export function foreignLine(payment: PaymentView): string | null {
  if (!payment.fx || payment.currency === 'NGN') return null
  const symbol = payment.currency === 'USD' ? '$' : payment.currency === 'GBP' ? '£' : '€'
  const worth = toAmount(dec(payment.amountNgn).plus(payment.changeNgn))
  const change = dec(payment.changeNgn).greaterThan(0)
    ? ` · ${naira(payment.changeNgn)} change`
    : ''
  return `${tenderAmount(payment.amount, payment.currency)} · ≈ ${naira(worth)} at ₦${formatFxRate(payment.fx.rate)}/${symbol}, ${payment.fx.source === 'market' ? 'Market' : 'CBN'}, ${formatRateDate(payment.fx.date)}${change}`
}

// The muted line under naira cash with change (bug report P3-10): "Tendered ₦20,000.00 · ₦5,000.00
// change". Cash taken without Tendered typed records no change, so it has no line.
export function tenderedLine(
  payment: Pick<PaymentView, 'method' | 'currency' | 'amountNgn' | 'changeNgn'>,
): string | null {
  if (payment.method !== 'cash' || payment.currency !== 'NGN') return null
  if (!dec(payment.changeNgn).greaterThan(0)) return null
  const tendered = toAmount(dec(payment.amountNgn).plus(payment.changeNgn))
  return `Tendered ${naira(tendered)} · ${naira(payment.changeNgn)} change`
}

// "Balance ₦14,500.00", "Settled", "Credit ₦38,000.00"; a folio nothing was ever posted to reads
// "Nothing posted", never "Settled" (fix brief D57).
export function balanceText(
  balance: string,
  totals?: { charges: string; payments: string },
): {
  tone: 'owed' | 'settled' | 'credit' | 'empty'
  text: string
} {
  const value = dec(balance)
  if (value.isZero()) {
    const empty = totals && dec(totals.charges).isZero() && dec(totals.payments).isZero()
    return empty ? { tone: 'empty', text: 'Nothing posted' } : { tone: 'settled', text: 'Settled' }
  }
  return value.isNegative()
    ? { tone: 'credit', text: `Credit ${naira(toAmount(value.abs()))}` }
    : { tone: 'owed', text: naira(balance) }
}

// The folio's headline (bug report P2-13): with room nights still to post to this folio, what is due
// at check-out after them, never the posted balance alone (a guest ₦2,000 ahead read "Credit
// ₦72,000.00" with a ₦74,000.00 night still to post), and the posted balance as the second line.
// Without nights to post, the balance as before ("Balance ₦14,500.00", "Settled", "Credit …").
export function folioHeadline(
  balance: string,
  unposted: { total: string; nights: number },
  totals?: { charges: string; payments: string },
): {
  tone: 'owed' | 'settled' | 'credit' | 'empty'
  text: string
  ledger: string | null
} {
  const posted = balanceText(balance, totals)
  if (unposted.nights === 0) {
    return {
      ...posted,
      text: posted.tone === 'owed' ? `Balance ${posted.text}` : posted.text,
      ledger: null,
    }
  }
  const due = dec(balance).plus(unposted.total)
  const value = dec(balance)
  const ledger = value.isNegative()
    ? `Balance so far: credit ${naira(toAmount(value.abs()))}`
    : `Balance so far ${naira(toAmount(value))}`
  if (due.isZero()) return { tone: 'settled', text: 'Nothing due at check-out', ledger }
  return due.isNegative()
    ? { tone: 'credit', text: `Credit ${naira(toAmount(due.abs()))} at check-out`, ledger }
    : { tone: 'owed', text: `Due at check-out ${naira(toAmount(due))}`, ledger }
}

export const signed = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// What the dialog says is due (round 2 N1: one amount everywhere, the header, the first line's
// amount, the overpayment note and the footer): "balance ₦14,500.00", "₦560,000.00 due at
// check-out, incl. 1 night still to post", "deposit due ₦140,000.00 · ₦280,000.00 left on the
// stay", "credit ₦38,000.00", "nothing owed".
export function dialogSubtitle(
  balance: string,
  target: string,
  deposit?: { due: string; stayLeft: string; none?: boolean | undefined },
  unpostedNights = 0,
): string {
  if (deposit) {
    // A booking whose plan asks no deposit isn't "paid" (owner, 26 Dec 2026).
    const due = dec(deposit.due).greaterThan(0)
      ? `deposit due ${naira(toAmount(deposit.due))}`
      : deposit.none
        ? 'no deposit due'
        : 'deposit paid'
    return `${due} · ${naira(toAmount(dec(deposit.stayLeft)))} left on the stay`
  }
  if (dec(target).greaterThan(balance) && dec(target).greaterThan(0)) {
    const nights = unpostedNights === 1 ? '1 night' : `${unpostedNights} nights`
    return unpostedNights > 0
      ? `${naira(target)} due at check-out, incl. ${nights} still to post`
      : `${naira(target)} due at check-out`
  }
  if (dec(balance).greaterThan(0)) return `balance ${naira(balance)}`
  if (dec(balance).isNegative()) return `credit ${naira(toAmount(dec(balance).abs()))}`
  return 'nothing owed'
}

// The footer's "after", against the same amount due: what is left to pay, or the credit; for a
// deposit, what the stay still owes. `due` says the amount includes nights still to post. `undecided`
// until Give change or Keep as credit is chosen (round 3 N1): the extra, all lines together, is
// never called a credit before then.
export function afterWords(
  after: string,
  deposit: boolean,
  due = false,
  undecided = false,
): string {
  const value = dec(after)
  if (undecided && value.isNegative()) {
    return `${naira(toAmount(value.abs()))} extra, not decided yet`
  }
  if (deposit) {
    return value.isNegative()
      ? `${naira(toAmount(value.abs()))} over the stay`
      : `${naira(after)} left on the stay`
  }
  if (value.isNegative()) return `Credit after ${naira(toAmount(value.abs()))}`
  return due ? `Left to pay ${naira(after)}` : `Balance after ${naira(after)}`
}

// Fix brief D23: a zero, negative or malformed price says so on the field, on leaving it and on
// Post, never silently nothing.
export function priceProblem(value: string): string | undefined {
  const typed = clean(value).replace(/^₦/, '')
  if (!typed) return 'Enter the price incl. taxes.'
  if (/^-/.test(typed)) return "A charge can't be negative. Enter the price above ₦0.00."
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(typed)) return 'Enter the price with up to 2 decimal places.'
  if (!dec(typed).greaterThan(0)) return 'Enter a price above ₦0.00.'
  return undefined
}
