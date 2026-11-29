// Words and figures for folios, payments and check-out, as the spec's UI copy writes them. Pure, so
// they are tested without a browser; amounts through @vento/shared's decimal helpers.
import {
  dec,
  type FxCurrency,
  foreignCash,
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
export type TenderKey = 'cash' | `cash_${FxCurrency}` | 'bank_transfer' | 'pos_terminal'

export const TENDER_LABELS: Record<TenderKey, string> = {
  cash: 'Cash ₦',
  cash_USD: 'Cash US$',
  cash_GBP: 'Cash £',
  cash_EUR: 'Cash €',
  bank_transfer: 'Bank transfer',
  pos_terminal: 'POS terminal',
}

const SHORT: Record<TenderKey, string> = {
  cash: 'cash',
  cash_USD: 'US$ cash',
  cash_GBP: '£ cash',
  cash_EUR: '€ cash',
  bank_transfer: 'transfer',
  pos_terminal: 'POS',
}

export function tendersOf(options: PaymentOptions): TenderKey[] {
  const keys: TenderKey[] = []
  if (options.cash.on) {
    keys.push('cash')
    for (const currency of options.cash.foreign) keys.push(`cash_${currency}`)
  }
  if (options.transfer.on) keys.push('bank_transfer')
  if (options.pos.on && options.pos.terminals.length) keys.push('pos_terminal')
  return keys
}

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
}

const isAmount = (value: string) => /^\d{1,12}(\.\d{1,2})?$/.test(value.replace(/,/g, '').trim())
export const clean = (value: string) => value.replace(/,/g, '').trim()

// What a line pays on the folio in naira (foreign cash at the rate, never more than is owed), and
// the change the drawer gives back in naira.
export function lineFigures(line: Line, options: PaymentOptions | undefined, owed: string) {
  const amount = isAmount(line.amount) ? clean(line.amount) : '0'
  const currency = currencyOf(line.tender)
  if (currency === 'NGN') {
    const tendered = isAmount(line.tendered) ? clean(line.tendered) : null
    const change =
      line.tender === 'cash' && tendered && dec(tendered).greaterThan(amount)
        ? toAmount(dec(tendered).minus(amount))
        : '0.00'
    return {
      appliedNgn: toAmount(amount),
      changeNgn: change,
      rate: null,
      worthNgn: toAmount(amount),
    }
  }
  const fx = options?.fx.find((f) => f.currency === currency)
  const rate = line.market && fx?.market ? fx.market : fx?.cbn
  if (!rate) return { appliedNgn: '0.00', changeNgn: '0.00', rate: null, worthNgn: '0.00' }
  const worked = foreignCash({ amount, rate: rate.rate, owed })
  return { ...worked, rate: { ...rate, currency } }
}

// The lines in order, each against what is still owed after the ones before it.
export function linesFigures(
  lines: readonly Line[],
  options: PaymentOptions | undefined,
  balance: string,
) {
  let owed = dec(balance)
  return lines.map((line) => {
    const figures = lineFigures(line, options, toAmount(owed))
    owed = owed.minus(figures.appliedNgn)
    return figures
  })
}

// "Take ₦14,500.00 by POS", "Take $10.00 · give ₦1,700.00 change", "Take $40.00 + ₦27,687.50"
export function takeLabel(lines: readonly Line[], figures: ReturnType<typeof linesFigures>) {
  const valid = lines.filter(
    (line) => isAmount(line.amount) && dec(clean(line.amount)).greaterThan(0),
  )
  if (valid.length === 0) return 'Take payment'
  const shown = valid.map((line) =>
    tenderAmount(toAmount(clean(line.amount)), currencyOf(line.tender)),
  )
  const change = figures.reduce((sum, f) => sum.plus(f.changeNgn), dec('0'))
  const foreign = valid.some((line) => currencyOf(line.tender) !== 'NGN')
  if (valid.length === 1) {
    const [line] = valid as [Line]
    if (foreign && change.greaterThan(0))
      return `Take ${shown[0]} · give ${naira(toAmount(change))} change`
    return `Take ${shown[0]} by ${SHORT[line.tender]}`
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
  const how =
    payment.method === 'cash'
      ? payment.currency === 'NGN'
        ? 'Cash'
        : `Cash ${tenderAmount(payment.amount, payment.currency)}`
      : payment.method === 'pos_terminal'
        ? `POS terminal · ${payment.terminalLabel ?? ''}${payment.reference ? ` · RRN ${payment.reference}` : ''}`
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

// "Balance ₦14,500.00", "Settled", "Credit ₦38,000.00"
export function balanceText(balance: string): {
  tone: 'owed' | 'settled' | 'credit'
  text: string
} {
  const value = dec(balance)
  if (value.isZero()) return { tone: 'settled', text: 'Settled' }
  return value.isNegative()
    ? { tone: 'credit', text: `Credit ${naira(toAmount(value.abs()))}` }
    : { tone: 'owed', text: naira(balance) }
}

export const signed = (amount: string) => formatMoney({ amount, currency: 'NGN' })
