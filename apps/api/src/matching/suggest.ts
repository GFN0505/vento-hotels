// Suggestions (spec: "Suggestions"): computed when the queue loads, never stored; Match re-checks
// everything. One per row, the best: a rule hit (held back by the importer rule, or not unique), a
// split of 2–3 lines from one sender, amount and date, or (POS) amount and time on another terminal.
// With none, the row says so, or states a reference or RRN found with a different amount.
import {
  CONFIDENCE_RANK,
  type Confidence,
  daysFrom,
  formatRateDate,
  type Suggestion,
} from '@vento/shared'
import { type Access, can } from '../tenancy/access.ts'
import { canAccess } from './context.ts'
import { possessive } from './errors.ts'
import { lineFrom, type PoolLine, type PoolPayment } from './pool.ts'
import { classify, nearMiss, type RuleContext, splitFor } from './rules.ts'
import { money } from './views.ts'

type Pair = { line: PoolLine; payment: PoolPayment; confidence: Confidence }

export type Suggestions = {
  forLine: (line: PoolLine) => Suggestion
  forPayment: (payment: PoolPayment) => Suggestion
  // Every pairing for one row, best first (the Find sheet).
  pairsOfLine: (line: PoolLine) => Pair[]
  pairsOfPayment: (payment: PoolPayment) => Pair[]
  splitOf: (payment: PoolPayment) => PoolLine[] | null
}

const rank = (a: Pair, b: Pair) =>
  CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] ||
  Math.abs(daysFrom(a.line.date, a.payment.businessDate)) -
    Math.abs(daysFrom(b.line.date, b.payment.businessDate))

export function suggestions(
  access: Access,
  lines: readonly PoolLine[],
  payments: readonly PoolPayment[],
  ctx: RuleContext,
): Suggestions {
  const pairs: Pair[] = []
  for (const line of lines) {
    for (const payment of payments) {
      const confidence = classify(line, payment, ctx)
      if (confidence) pairs.push({ line, payment, confidence })
    }
  }
  const splits = new Map<string, PoolLine[]>()
  for (const payment of payments) {
    if (pairs.some((p) => p.payment.id === payment.id && CONFIDENCE_RANK[p.confidence] <= 2))
      continue
    const split = splitFor(payment, lines, ctx)
    if (split) splits.set(payment.id, split)
  }
  const splitOfLine = new Map<string, PoolPayment>()
  for (const payment of payments) {
    for (const line of splits.get(payment.id) ?? []) {
      if (!splitOfLine.has(line.id)) splitOfLine.set(line.id, payment)
    }
  }
  const pairsOfLine = (line: PoolLine) => pairs.filter((p) => p.line.id === line.id).sort(rank)
  const pairsOfPayment = (payment: PoolPayment) =>
    pairs.filter((p) => p.payment.id === payment.id).sort(rank)
  const accepts = (payment: PoolPayment) =>
    can(access, 'payment.match') &&
    payment.byMemberId !== access.memberId &&
    canAccess(access, payment.propertyId)
  const selfNote = (line: PoolLine, payment: PoolPayment) =>
    `Needs another manager: ${payment.byName} took this ${payment.method === 'pos_terminal' ? 'card payment' : 'transfer'} and imported the ${line.kind === 'terminal' ? 'report' : 'statement'}.`
  const paymentWords = (payment: PoolPayment) =>
    `${payment.guestName} · ${payment.folioLetter ? `Folio ${payment.folioLetter}` : payment.reservationNumber} · ${money(payment.amount, payment.currency)}`
  const lineWords = (line: PoolLine) =>
    `${formatRateDate(line.date, false)} · ${lineFrom(line)} · ${money(line.amount, line.currency)}`

  function splitSuggestion(payment: PoolPayment, focus: PoolLine | null): Suggestion {
    const split = splits.get(payment.id) ?? []
    const others = split.filter((line) => line.id !== focus?.id)
    const words = focus
      ? `${paymentWords(payment)} with ${others.length} other ${others.length === 1 ? 'line' : 'lines'} (${others.map((l) => money(l.amount, l.currency)).join(', ')})`
      : `${split.length} lines · ${split.map((l) => `${lineFrom(l)} ${money(l.amount, l.currency)}`).join(' + ')}`
    return {
      confidence: 'medium_split',
      words,
      note: null,
      paymentId: payment.id,
      lineIds: split.map((line) => line.id),
      canAccept: accepts(payment),
    }
  }

  function forLine(line: PoolLine): Suggestion {
    const best = pairsOfLine(line)[0]
    const split = splitOfLine.get(line.id)
    if (split && (!best || CONFIDENCE_RANK[best.confidence] > CONFIDENCE_RANK.medium_split)) {
      return splitSuggestion(split, line)
    }
    if (best) {
      return {
        confidence: best.confidence,
        words: paymentWords(best.payment),
        note: best.confidence === 'high_self' ? selfNote(line, best.payment) : null,
        paymentId: best.payment.id,
        lineIds: [line.id],
        canAccept: accepts(best.payment),
      }
    }
    const miss = payments.find((payment) => nearMiss(line, payment))
    return {
      confidence: 'none',
      words: 'No desk payment matches this amount and date.',
      note: miss
        ? `${miss.method === 'pos_terminal' ? `RRN ${miss.reference}` : 'The reference'} matches a ${money(miss.amount, miss.currency)} payment on ${possessive(miss.guestName)} booking, but this line is ${money(line.amount, line.currency)}. Amounts must agree.`
        : null,
      paymentId: null,
      lineIds: [],
      canAccept: false,
    }
  }

  function forPayment(payment: PoolPayment): Suggestion {
    const best = pairsOfPayment(payment)[0]
    if (
      splits.has(payment.id) &&
      (!best || CONFIDENCE_RANK[best.confidence] > CONFIDENCE_RANK.medium_split)
    ) {
      return splitSuggestion(payment, null)
    }
    if (best) {
      return {
        confidence: best.confidence,
        words: lineWords(best.line),
        note: best.confidence === 'high_self' ? selfNote(best.line, payment) : null,
        paymentId: payment.id,
        lineIds: [best.line.id],
        canAccept: accepts(payment),
      }
    }
    return {
      confidence: 'none',
      words: 'No bank or terminal line matches this amount and date.',
      note: null,
      paymentId: null,
      lineIds: [],
      canAccept: false,
    }
  }

  return {
    forLine,
    forPayment,
    pairsOfLine,
    pairsOfPayment,
    splitOf: (payment) => splits.get(payment.id) ?? null,
  }
}
