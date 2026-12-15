// Words and figures for payment matching, as the spec's UI copy writes them. Pure, so they are
// tested without a browser; amounts through @vento/shared's decimal helpers.
import {
  type Candidate,
  CONFIDENCE_LABELS,
  type Confidence,
  dec,
  formatMoney,
  formatRateDate,
  type ImportJobView,
  sumAmounts,
  toAmount,
  withinFeeBand,
} from '@vento/shared'

export const money = (amount: string, currency = 'NGN') =>
  formatMoney({ amount, currency: currency as 'NGN' })

// "25 Nov 10:02", or "25 Nov" without a time.
export const when = (date: string, time?: string | null) =>
  `${formatRateDate(date, false)}${time ? ` ${time.slice(0, 5)}` : ''}`

export const confidenceLabel = (confidence: Confidence) => CONFIDENCE_LABELS[confidence]

export function confidenceTone(confidence: Confidence): 'emerald' | 'amber' | 'blue' | 'slate' {
  if (confidence === 'high_self') return 'amber'
  if (confidence.startsWith('high')) return 'emerald'
  if (confidence.startsWith('medium')) return 'blue'
  return 'slate'
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// "9 rows · 6 credits to import · 1 debit skipped · 1 line already imported · 1 row to fix"
export function previewSummary(job: Pick<ImportJobView, 'kind' | 'counts'>): string {
  const c = job.counts
  const credits = job.kind === 'terminal_report' ? 'card payments' : 'credits'
  return [
    plural(c.rows, 'row'),
    `${c.credits} ${c.credits === 1 ? credits.replace(/s$/, '') : credits} to import`,
    c.moneyOut ? `${c.moneyOut} money out` : null,
    c.debits ? `${plural(c.debits, 'debit')} skipped` : null,
    c.declined ? `${c.declined} declined or reversed skipped` : null,
    c.duplicates ? `${plural(c.duplicates, 'line')} already imported` : null,
    c.problems ? `${plural(c.problems, 'row')} to fix` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

// "1 matched automatically · 2 terminal settlements set aside · 2 lines suggested for 1 payment · 1 left to match"
export function resultSummary(result: NonNullable<ImportJobView['result']>): string {
  return [
    `${result.matched} matched automatically`,
    result.settlements ? `${plural(result.settlements, 'terminal settlement')} set aside` : null,
    result.paystack ? `${plural(result.paystack, 'Paystack settlement')} set aside` : null,
    result.suggestedLines
      ? `${plural(result.suggestedLines, 'line')} suggested for ${plural(result.suggestedPayments, 'payment')}`
      : null,
    `${result.left} left to match`,
    result.moneyOut ? `${result.moneyOut} money out to explain` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

export type Selection = { amount: string; settledAmount: string | null }

// The match sheet's arithmetic: what's picked, and whether it agrees with the payment (transfers
// exactly; POS the gross, or the settled amount within the hotel's fee band).
export function selectionCheck(
  payment: { amount: string; currency: string; method: 'bank_transfer' | 'pos_terminal' },
  lines: readonly Selection[],
  posFeeMaxPercent: string,
): { total: string; agrees: boolean; difference: string } {
  const total = sumAmounts(lines.map((line) => line.amount))
  const difference = toAmount(dec(total).minus(payment.amount).abs())
  let agrees = lines.length > 0 && dec(total).equals(payment.amount)
  if (!agrees && payment.method === 'pos_terminal' && lines.length > 0) {
    const settled = lines.every((line) => line.settledAmount !== null)
      ? sumAmounts(lines.map((line) => line.settledAmount ?? '0'))
      : null
    agrees = settled !== null && withinFeeBand(payment.amount, settled, posFeeMaxPercent)
  }
  return { total, agrees, difference }
}

// "Line is 6 days from the payment. Add a reason." when any picked line is outside the window.
export function furthestDays(candidates: readonly Pick<Candidate, 'daysApart'>[]): number {
  return Math.max(0, ...candidates.map((c) => Math.abs(c.daysApart)))
}
