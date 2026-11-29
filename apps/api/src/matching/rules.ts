// The matching rules (spec: "Automatic matching", "Suggestions"), pure over pool rows so they can be
// tested without a database. Automatic: rule 1 (reference) and rule 2 (RRN) when the pairing is the
// only one both ways; rule 3 (name, amount and date) when no reference hit and the pairing is the
// only one both ways. Never automatic: amount differences, splits, another terminal, two or more
// candidates, and a payment taken by the person who imported the line (held back).
import {
  ANOTHER_TERMINAL_MINUTES,
  type Confidence,
  daysFrom,
  dec,
  findSplit,
  instantAt,
  type MatchRule,
  namesSender,
  posAgrees,
  referenceFound,
  withinWindow,
} from '@vento/shared'
import type { Settings } from './context.ts'
import type { PoolLine, PoolPayment } from './pool.ts'

export type RuleContext = { settings: Map<string, Settings>; timeZone: string }

const DEFAULT: Settings = { dateWindowDays: 2, posFeeMaxPercent: '0.50', flagAfterDays: 2 }
export const settingsOf = (ctx: RuleContext, payment: PoolPayment) =>
  ctx.settings.get(payment.propertyId) ?? DEFAULT

// The pairing is possible at all: the line is on the payment's account (transfers, same currency)
// or the payment's hotel's terminals (POS).
export function sameSource(line: PoolLine, payment: PoolPayment, anyTerminal = false): boolean {
  if (payment.method === 'bank_transfer') {
    return (
      line.kind === 'bank' &&
      line.bankAccountId === payment.bankAccountId &&
      line.currency === payment.currency
    )
  }
  if (line.kind !== 'terminal' || line.propertyId !== payment.propertyId) return false
  return anyTerminal || line.posTerminalId === payment.posTerminalId
}

export function amountsAgree(line: PoolLine, payment: PoolPayment, ctx: RuleContext): boolean {
  if (payment.method === 'bank_transfer') return dec(line.amount).equals(payment.amount)
  return posAgrees(payment.amount, line, settingsOf(ctx, payment).posFeeMaxPercent)
}

export const inWindow = (line: PoolLine, payment: PoolPayment, ctx: RuleContext) =>
  withinWindow(line.date, payment.businessDate, settingsOf(ctx, payment).dateWindowDays)

// Rule 1 or 2: the reference or RRN, with the amount agreeing and inside the window.
export function strongRule(
  line: PoolLine,
  payment: PoolPayment,
  ctx: RuleContext,
): MatchRule | null {
  if (!sameSource(line, payment) || !inWindow(line, payment, ctx)) return null
  if (!amountsAgree(line, payment, ctx)) return null
  if (payment.method === 'pos_terminal') return line.rrn === payment.reference ? 'rrn' : null
  return referenceFound(payment.reference, line.reference, line.narration) ? 'reference' : null
}

// The name rule's own part: the sender's name (else the guest's) in the narration.
export const senderOf = (payment: PoolPayment) => payment.senderName ?? payment.guestName

export function nameHit(line: PoolLine, payment: PoolPayment, ctx: RuleContext): boolean {
  if (payment.method !== 'bank_transfer' || !sameSource(line, payment)) return false
  if (!inWindow(line, payment, ctx) || !amountsAgree(line, payment, ctx)) return false
  return namesSender(senderOf(payment), line.narration)
}

export type AutoPair = { line: PoolLine; payment: PoolPayment; rule: MatchRule; held: boolean }

function uniquePairs(
  pairs: { line: PoolLine; payment: PoolPayment }[],
): { line: PoolLine; payment: PoolPayment }[] {
  const perLine = new Map<string, number>()
  const perPayment = new Map<string, number>()
  for (const { line, payment } of pairs) {
    perLine.set(line.id, (perLine.get(line.id) ?? 0) + 1)
    perPayment.set(payment.id, (perPayment.get(payment.id) ?? 0) + 1)
  }
  return pairs.filter((p) => perLine.get(p.line.id) === 1 && perPayment.get(p.payment.id) === 1)
}

// Every pairing the rules would make, with `held` for the importer's own payments.
export function autoPairs(
  lines: readonly PoolLine[],
  payments: readonly PoolPayment[],
  ctx: RuleContext,
): AutoPair[] {
  const strong: { line: PoolLine; payment: PoolPayment; rule: MatchRule }[] = []
  for (const line of lines) {
    for (const payment of payments) {
      const rule = strongRule(line, payment, ctx)
      if (rule) strong.push({ line, payment, rule })
    }
  }
  const strongLines = new Set(strong.map((p) => p.line.id))
  const strongPayments = new Set(strong.map((p) => p.payment.id))
  const named: { line: PoolLine; payment: PoolPayment }[] = []
  for (const line of lines) {
    if (strongLines.has(line.id)) continue
    for (const payment of payments) {
      if (strongPayments.has(payment.id)) continue
      if (payment.reference && referenceFound(payment.reference, line.reference, line.narration))
        continue
      if (nameHit(line, payment, ctx)) named.push({ line, payment })
    }
  }
  const ruleOf = new Map(strong.map((p) => [`${p.line.id}:${p.payment.id}`, p.rule]))
  return [...uniquePairs(strong), ...uniquePairs(named)].map(({ line, payment }) => ({
    line,
    payment,
    rule: ruleOf.get(`${line.id}:${payment.id}`) ?? 'name',
    held: line.importedBy === payment.byMemberId,
  }))
}

function minutesApart(line: PoolLine, payment: PoolPayment, timeZone: string): number | null {
  if (!line.time) return null
  const at = instantAt(line.date, line.time, timeZone)
  return Math.abs(at.getTime() - payment.occurredAt.getTime()) / 60_000
}

// How good one pairing is, for suggestions (ignoring whether it is the only one).
export function classify(
  line: PoolLine,
  payment: PoolPayment,
  ctx: RuleContext,
): Confidence | null {
  const held = line.importedBy === payment.byMemberId
  const rule = strongRule(line, payment, ctx)
  if (rule) return held ? 'high_self' : rule === 'rrn' ? 'high_rrn' : 'high_reference'
  if (nameHit(line, payment, ctx)) return held ? 'high_self' : 'high_name'
  if (
    sameSource(line, payment) &&
    inWindow(line, payment, ctx) &&
    amountsAgree(line, payment, ctx)
  ) {
    return 'medium_amount'
  }
  if (
    payment.method === 'pos_terminal' &&
    sameSource(line, payment, true) &&
    line.posTerminalId !== payment.posTerminalId &&
    dec(line.amount).equals(payment.amount)
  ) {
    const apart = minutesApart(line, payment, ctx.timeZone)
    if (apart !== null && apart <= ANOTHER_TERMINAL_MINUTES) return 'medium_terminal'
  }
  return null
}

// A reference or RRN found with a different amount: shown as a fact, never a button.
export function nearMiss(line: PoolLine, payment: PoolPayment): boolean {
  if (!sameSource(line, payment)) return false
  if (dec(line.amount).equals(payment.amount)) return false
  return payment.method === 'pos_terminal'
    ? line.rrn === payment.reference
    : referenceFound(payment.reference, line.reference, line.narration)
}

// 2–3 unmatched bank lines on the payment's account, in its window, naming its sender, that add up
// to it exactly.
export function splitFor(
  payment: PoolPayment,
  lines: readonly PoolLine[],
  ctx: RuleContext,
): PoolLine[] | null {
  if (payment.method !== 'bank_transfer') return null
  const sender = senderOf(payment)
  const pool = lines.filter(
    (line) =>
      line.status === 'unmatched' &&
      sameSource(line, payment) &&
      inWindow(line, payment, ctx) &&
      dec(line.amount).lessThan(payment.amount) &&
      namesSender(sender, line.narration),
  )
  return pool.length >= 2 ? findSplit(pool, payment.amount) : null
}

export type TerminalDay = {
  posTerminalId: string
  bankAccountId: string
  propertyId: string
  label: string
  date: string
  total: string
  windowDays: number
}

// A bank line equal to one terminal's settled total for one day, on the account it settles into,
// 0 to window days after: set aside as a terminal settlement (only when unique both ways).
export function settlementPairs(
  lines: readonly PoolLine[],
  days: readonly TerminalDay[],
): { line: PoolLine; day: TerminalDay }[] {
  const pairs: { line: PoolLine; day: TerminalDay }[] = []
  for (const line of lines) {
    if (line.kind !== 'bank' || line.currency !== 'NGN') continue
    for (const day of days) {
      const after = daysFrom(day.date, line.date)
      if (
        line.bankAccountId === day.bankAccountId &&
        after >= 0 &&
        after <= day.windowDays &&
        dec(line.amount).equals(day.total)
      ) {
        pairs.push({ line, day })
      }
    }
  }
  const key = (day: TerminalDay) => `${day.posTerminalId}:${day.date}`
  const perLine = new Map<string, number>()
  const perDay = new Map<string, number>()
  for (const { line, day } of pairs) {
    perLine.set(line.id, (perLine.get(line.id) ?? 0) + 1)
    perDay.set(key(day), (perDay.get(key(day)) ?? 0) + 1)
  }
  return pairs.filter((p) => perLine.get(p.line.id) === 1 && perDay.get(key(p.day)) === 1)
}
