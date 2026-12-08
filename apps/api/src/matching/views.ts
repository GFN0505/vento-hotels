// How a statement line and a desk payment read in the queue: who, what, how old, and (from
// suggest.ts) the best pairing. References are masked; RRNs are short enough to show whole.
import {
  type AccountSuggestion,
  ageWords,
  type DeskPaymentView,
  daysFrom,
  FX_SOURCE_LABELS,
  FX_SYMBOLS,
  type FxCurrency,
  formatFxRate,
  formatMoney,
  formatRateDate,
  maskReference,
  type StatementLineView,
  type Suggestion,
} from '@vento/shared'
import type { AccountUses } from './context.ts'
import { lineAccount, lineFrom, type PoolLine, type PoolPayment, shortAccount } from './pool.ts'

export type ViewContext = {
  hotelId: string
  businessDate: string
  flagAfterDays: number
  uses: AccountUses
}

const age = (ctx: ViewContext, date: string) => Math.max(0, daysFrom(date, ctx.businessDate))

// Brick 12: whether this reader can receive the line to a corporate account, and the account it
// looks like (city-ledger/receive.ts `receiveHintsFor`).
export type ReceiveHint = { canReceive: boolean; suggestion: AccountSuggestion | null }

export function lineView(
  line: PoolLine,
  ctx: ViewContext,
  suggestion: Suggestion | null,
  receive: ReceiveHint | undefined = undefined,
): StatementLineView {
  const days = age(ctx, line.date)
  const shared =
    line.kind === 'bank' && line.bankAccountId
      ? (ctx.uses.hotelsOf.get(line.bankAccountId) ?? [])
          .filter((hotel) => hotel.id !== ctx.hotelId)
          .map((hotel) => hotel.name)
      : []
  return {
    id: line.id,
    kind: line.kind,
    date: line.date,
    time: line.time,
    from: lineFrom(line),
    narration: line.narration,
    reference: line.reference ? maskReference(line.reference) : null,
    rrn: line.rrn,
    account: lineAccount(line),
    currency: line.currency,
    amount: line.amount,
    fee: line.fee,
    settledAmount: line.settledAmount,
    status: line.status,
    ageDays: days,
    ageWords: ageWords(days, ctx.flagAfterDays),
    over: days > ctx.flagAfterDays,
    sharedWith: shared,
    suggestion,
    cityLedger: receive?.suggestion
      ? {
          accountId: receive.suggestion.accountId,
          name: receive.suggestion.name,
          number: receive.suggestion.number,
          reason: receive.suggestion.reason,
        }
      : null,
    canReceive: receive?.canReceive ?? false,
  }
}

export const money = (amount: string, currency: string) =>
  formatMoney({ amount, currency: currency as 'NGN' })

export function methodWords(payment: PoolPayment): string {
  if (payment.method === 'pos_terminal') {
    return `POS · ${payment.provider ?? 'Terminal'} · ${payment.terminalName ?? ''} · RRN ${payment.reference ?? ''}`
  }
  return `Transfer · ref ${payment.reference ? maskReference(payment.reference) : '—'}`
}

export function fxWords(payment: PoolPayment): string | null {
  if (payment.currency === 'NGN' || !payment.fxRate || !payment.fxSource || !payment.fxRateDate) {
    return null
  }
  const symbol = FX_SYMBOLS[payment.currency as FxCurrency] ?? payment.currency
  return `≈ ${money(payment.amountNgn, 'NGN')} at ₦${formatFxRate(payment.fxRate)}/${symbol}, ${FX_SOURCE_LABELS[payment.fxSource]}, ${formatRateDate(payment.fxRateDate)}`
}

export function paymentView(
  payment: PoolPayment,
  ctx: ViewContext,
  suggestion: Suggestion | null,
): DeskPaymentView {
  const days = age(ctx, payment.businessDate)
  return {
    id: payment.id,
    method: payment.method,
    takenAt: payment.occurredAt.toISOString(),
    businessDate: payment.businessDate,
    stayId: payment.stayId,
    reservationId: payment.reservationId,
    reservationNumber: payment.reservationNumber,
    guestName: payment.guestName,
    folio: payment.folioLetter ? `Folio ${payment.folioLetter}` : 'Restaurant check',
    methodWords: methodWords(payment),
    account:
      payment.method === 'bank_transfer' ? shortAccount(payment.bankName, payment.last4) : null,
    currency: payment.currency,
    amount: payment.amount,
    amountNgn: payment.amountNgn,
    fxWords: fxWords(payment),
    takenBy: payment.byName,
    takenByMemberId: payment.byMemberId,
    confirmation:
      payment.method === 'bank_transfer'
        ? payment.confirmedBy
          ? `Confirmed by ${payment.confirmedBy}`
          : 'Not confirmed'
        : null,
    ageDays: days,
    ageWords: ageWords(days, ctx.flagAfterDays),
    over: days > ctx.flagAfterDays,
    suggestion,
  }
}
