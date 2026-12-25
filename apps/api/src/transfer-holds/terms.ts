// What becomes of a transfer the hotel hasn't confirmed when its booking is cancelled (B10): the
// terms the guest booked on, applied to money that may be on its way. The guest's page and the
// reservation read it here, so both say the same.
import { Decimal, dec, penaltyApplies, toAmount } from '@vento/shared'
import type { StoredTerms } from '../reservations/change/load.ts'
import type { HoldRow } from './context.ts'

type Stay = { terms: StoredTerms; cancellationDeadline: Date | null }

// The charge for cancelling at `at`, whether or not any money was received yet.
export function agreedCharge(stays: readonly Stay[], at: Date): string {
  const charge = stays.reduce((sum, { terms, cancellationDeadline }) => {
    const amount = toAmount(terms.penaltyAmount)
    const applies = penaltyApplies({
      guaranteed: true,
      policy: terms.cancellation,
      deadline: cancellationDeadline,
      now: at,
      amount,
    })
    return applies ? sum.plus(amount) : sum
  }, dec('0'))
  return toAmount(charge)
}

// The held transfer, split: what the hotel keeps and what goes back (naira).
export function splitOf(
  hold: Pick<HoldRow, 'amount' | 'endedAt'>,
  stays: readonly Stay[],
  now = new Date(),
): { kept: string; back: string } {
  const kept = Decimal.min(dec(agreedCharge(stays, hold.endedAt ?? now)), dec(hold.amount))
  return { kept: toAmount(kept), back: toAmount(dec(hold.amount).minus(kept)) }
}
