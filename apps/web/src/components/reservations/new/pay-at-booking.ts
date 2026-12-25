// Decision 0053: a rate whose deposit is due at booking (Non-refundable: "Paid in full at booking")
// is booked only with it taken in the same step, by cash or POS on the taker's open shift. A typed
// transfer isn't seen money, and Paystack isn't paid yet, so neither books it.
import { dec, type PaymentOptions, type StayQuote, toAmount } from '@vento/shared'
import { type Line, linesFigures } from '../../folio/format'
import { naira } from '../format'
import type { Draft } from './booking-draft'

// What must be taken to book, or undefined when the rate doesn't ask for it now.
export function dueAtBooking(
  quote: Pick<StayQuote, 'deposit' | 'terms'> | undefined,
  draft: Pick<Draft, 'corporate'>,
): string | undefined {
  const rule = quote?.terms.deposit
  if (!quote?.deposit || !rule || rule.kind === 'none' || rule.due.kind !== 'at_booking') {
    return undefined
  }
  // A company with credit guarantees the booking: no deposit (brick 12).
  if (draft.corporate?.billable && draft.corporate.paysFor !== 'nothing') return undefined
  return quote.deposit.amount
}

// Why Book can't go ahead with these lines, or undefined.
export function payAtBookingProblem(
  lines: readonly Line[],
  options: PaymentOptions | undefined,
  due: string,
): string | undefined {
  if (!options?.shift)
    return 'This rate is paid at booking. Open a shift to take the payment, or pick another rate.'
  if (!lines.length) return `This rate is paid at booking. Take ${naira(due)} by cash or POS.`
  if (lines.some((line) => line.tender === 'card')) {
    return 'Card goes through Paystack, which isn’t paid yet. Take it on the POS terminal.'
  }
  if (lines.some((line) => line.tender === 'bank_transfer')) {
    return 'A transfer typed here isn’t confirmed. Take cash or POS, or pick another rate.'
  }
  const figures = linesFigures(lines, options, due, due)
  const taken = figures.reduce((sum, f) => sum.plus(f.appliedNgn), dec('0'))
  if (taken.lessThan(due)) {
    return `${naira(toAmount(dec(due).minus(taken)))} more to take: this rate is paid at booking.`
  }
  return undefined
}
