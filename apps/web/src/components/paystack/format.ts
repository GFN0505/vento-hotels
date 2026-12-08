// Paystack's words at the desk (spec: stage-1-paystack-desk-payments.md, "UI copy"): the fee lines
// shown before anything is made, the countdown, the copied account details and each state's line.
// Pure, so they're tested without a browser; amounts through @vento/shared's helpers.
import {
  clockAt,
  dec,
  formatMoney,
  grossUp,
  type PaymentOptions,
  type PaymentRequestView,
  toAmount,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

type Paystack = NonNullable<PaymentOptions['paystack']>

// "Paystack fee ₦2,000.00 · paid by the guest" and "Guest transfers ₦301,900.00".
export function feeLines(paystack: Paystack, applied: string, kind: 'transfer' | 'card') {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(applied) || !dec(applied).greaterThan(0)) return null
  const up = grossUp({ applied, rate: paystack.rate, feePayer: paystack.feePayer })
  if (paystack.feePayer === 'hotel') {
    return {
      fee: `Paystack fee about ${naira(up.estimatedFee)} · paid by the hotel`,
      pays: `${kind === 'card' ? 'Guest pays' : 'Guest transfers'} ${naira(up.gross)}`,
      gross: up.gross,
    }
  }
  return {
    fee: `Paystack fee ${naira(up.guestFee)} · paid by the guest`,
    pays: `${kind === 'card' ? 'Guest pays' : 'Guest transfers'} ${naira(up.gross)}`,
    gross: up.gross,
  }
}

// "29:58"; "0:00" once it's passed.
export function countdown(expiresAt: string, now: number): string {
  const left = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000))
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
}

// "9912 345 678"
export const spacedAccount = (number: string) =>
  number.length === 10 ? `${number.slice(0, 4)} ${number.slice(4, 7)} ${number.slice(7)}` : number

// What Copy details puts on the clipboard for the guest's WhatsApp.
export function copiedDetails(request: PaymentRequestView): string {
  const account = request.account
  if (!account) return ''
  return `${request.hotelName} · transfer exactly ${naira(request.gross)} to ${account.number}, ${account.bank}, ${account.name}. For this payment only, until ${clockAt(request.expiresAt, request.timeZone)}.`
}

// The line each state reads.
export function stateWords(request: PaymentRequestView): string {
  const until = clockAt(request.expiresAt, request.timeZone)
  const payment = request.payment
  switch (request.status) {
    case 'paid':
      return payment?.differed
        ? `Paystack received ${naira(payment.received)}, not ${naira(request.gross)}. Balance ${naira(toAmount(dec(request.balance).greaterThan(0) ? request.balance : '0'))}`
        : `${naira(payment?.applied ?? request.applied)} received · Confirmed by Paystack`
    case 'expired':
      return request.kind === 'card'
        ? `No card payment by ${until}.`
        : `No transfer received by ${until}. If the guest paid late, Vento records it when Paystack confirms.`
    case 'stopped':
      return `Stopped waiting · ${request.stoppedByName ?? ''} · ${request.stoppedAt ? clockAt(request.stoppedAt, request.timeZone) : ''}`
    case 'failed':
      return "Paystack isn't answering. Take the transfer with its reference; your GM or the bank statement confirms it."
    default:
      return request.kind === 'transfer'
        ? 'Waiting for the transfer…'
        : 'Waiting for the card payment…'
  }
}

// "card", "transfer", or the booking site's checkout (Stage 4 brick 2).
const kindWord = (request: Pick<PaymentRequestView, 'kind'>) =>
  request.kind === 'card' ? 'card' : request.kind === 'checkout' ? 'checkout' : 'transfer'

// "Waiting for ₦301,900.00 · Paystack transfer · asked by Chiamaka Eze at 14:02 · expires 14:32";
// a site checkout: "Waiting for ₦82,315.00 · Paystack checkout · booking site · held until 14:32"
export function waitingCardLine(request: PaymentRequestView): string {
  if (request.kind === 'checkout') {
    return `Waiting for ${naira(request.gross)} · Paystack checkout · booking site · held until ${clockAt(request.expiresAt, request.timeZone)}`
  }
  return `Waiting for ${naira(request.gross)} · Paystack ${kindWord(request)} · asked by ${request.askedByName} at ${clockAt(request.askedAt, request.timeZone)} · expires ${clockAt(request.expiresAt, request.timeZone)}`
}

// The toast when it's paid.
export const paidToast = (request: PaymentRequestView) =>
  `${naira(request.payment?.applied ?? request.applied)} received by Paystack ${kindWord(request)}`
