// Payment matching (spec: docs/specs/stage-1-payment-matching.md): the pure rules the server matches
// by and the web app explains with. A bank or terminal line is evidence; a match ties one desk
// payment to the 1–3 lines that prove it arrived. Amounts are strings worked with decimal.js.
import { dec, percentOf, toAmount } from './money.ts'

// Per hotel on Settings › Payments › Matching; these are the defaults a new hotel gets.
export const MATCHING_DEFAULTS = {
  dateWindowDays: 2,
  posFeeMaxPercent: '0.50',
  flagAfterDays: 2,
} as const
export const MATCHING_LIMITS = {
  dateWindowDays: { min: 0, max: 7 },
  posFeeMaxPercent: { min: '0.00', max: '5.00' },
  flagAfterDays: { min: 1, max: 30 },
} as const

export const SPLIT_MAX_LINES = 3
export const MATCH_UNDO_SECONDS = 8
export const IMPORT_UNDO_HOURS = 24
export const IMPORT_MAX_ROWS = 5000
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024
export const ANOTHER_TERMINAL_MINUTES = 30
// A transfer reference shorter than this is too likely to appear by chance in a narration.
export const REFERENCE_MIN_LENGTH = 10

export const SET_ASIDE_CATEGORIES = [
  'other_income',
  'not_hotel',
  'terminal_settlement',
  'paystack_settlement',
] as const
export type SetAsideCategory = (typeof SET_ASIDE_CATEGORIES)[number]
export const SET_ASIDE_LABELS: Record<SetAsideCategory, { label: string; hint: string }> = {
  other_income: { label: 'Other income', hint: "Money for the hotel that isn't a guest's bill" },
  not_hotel: {
    label: 'Not a hotel payment',
    hint: "Owner's transfer, loan, between our accounts, returned refund",
  },
  terminal_settlement: {
    label: 'Terminal settlement',
    hint: 'Pick the terminal and day it settles',
  },
  // Brick 11b: usually set aside automatically; by hand from the same list as terminal days.
  paystack_settlement: {
    label: 'Paystack settlement',
    hint: "Paystack's payout of a day's Paystack payments",
  },
}

export const MATCH_HOWS = ['auto', 'accepted', 'manual'] as const
export type MatchHow = (typeof MATCH_HOWS)[number]
export const MATCH_RULES = ['reference', 'rrn', 'name'] as const
export type MatchRule = (typeof MATCH_RULES)[number]

export const CONFIDENCES = [
  'high_reference',
  'high_rrn',
  'high_name',
  'high_self',
  'medium_amount',
  'medium_split',
  'medium_terminal',
  'none',
] as const
export type Confidence = (typeof CONFIDENCES)[number]
export const CONFIDENCE_LABELS: Record<Confidence, string> = {
  high_reference: 'High · reference',
  high_rrn: 'High · RRN',
  high_name: 'High · name, amount and date',
  high_self: 'High · needs another manager',
  medium_amount: 'Medium · amount and date',
  medium_split: 'Medium · 2 transfers from the same sender',
  medium_terminal: 'Medium · amount and time · another terminal',
  none: 'None',
}
// Best first, when a row has more than one suggestion.
export const CONFIDENCE_RANK: Record<Confidence, number> = {
  high_reference: 0,
  high_rrn: 0,
  high_name: 1,
  high_self: 2,
  medium_split: 3,
  medium_amount: 4,
  medium_terminal: 5,
  none: 9,
}

export function howWords(how: MatchHow, rule: MatchRule | null): string {
  if (how === 'auto') {
    return `Automatic · ${rule === 'rrn' ? 'RRN' : rule === 'name' ? 'name' : 'reference'}`
  }
  return how === 'accepted' ? 'Accepted' : 'By hand'
}

// Upper case, letters and digits only: how references and narrations are compared.
export function normaliseReference(value: string): string {
  return stripAccents(value)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '')
}

// Rule 1: the payment's reference (10+ letters and digits) appears whole in the line's reference
// or narration.
export function referenceFound(reference: string | null, ...texts: (string | null)[]): boolean {
  if (!reference) return false
  const wanted = normaliseReference(reference)
  if (wanted.length < REFERENCE_MIN_LENGTH) return false
  return texts.some((text) => text !== null && normaliseReference(text).includes(wanted))
}

const TITLES = new Set([
  'MR',
  'MRS',
  'MS',
  'MISS',
  'DR',
  'PROF',
  'CHIEF',
  'ALHAJI',
  'ALHAJA',
  'ENGR',
  'SIR',
  'BARR',
  'PASTOR',
  'REV',
  'HON',
])
const SUFFIXES = new Set([
  'LTD',
  'LIMITED',
  'PLC',
  'SARL',
  'SA',
  'INC',
  'LLC',
  'CO',
  'COMPANY',
  'NIG',
  'NIGERIA',
  'ENT',
  'ENTERPRISES',
  'VENTURES',
  'GLOBAL',
  'AND',
])

// A sender's name as comparable words: no titles or company suffixes, no single letters.
export function nameTokens(name: string | null): string[] {
  if (!name) return []
  return stripAccents(name)
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((word) => word.length > 1 && !TITLES.has(word) && !SUFFIXES.has(word))
}

// Rule 3's name part: at least two of the name's words (one if it has only one) in the narration.
export function namesSender(name: string | null, narration: string | null): boolean {
  const wanted = nameTokens(name)
  if (wanted.length === 0 || !narration) return false
  const words = new Set(nameTokens(narration))
  const found = wanted.filter((word) => words.has(word)).length
  return found >= Math.min(2, wanted.length)
}

// POS: the settled amount is the payment less at most the hotel's maximum fee.
export function withinFeeBand(payment: string, settled: string, maxFeePercent: string): boolean {
  const pay = dec(payment)
  const net = dec(settled)
  const floor = dec(toAmount(pay.minus(percentOf(pay, maxFeePercent))))
  return net.lessThanOrEqualTo(pay) && net.greaterThanOrEqualTo(floor)
}

// A terminal line agrees with a POS payment: the gross is equal, or the settled amount is in the
// fee band.
export function posAgrees(
  payment: string,
  line: { amount: string; settledAmount: string | null },
  maxFeePercent: string,
): boolean {
  if (dec(line.amount).equals(payment)) return true
  return line.settledAmount !== null && withinFeeBand(payment, line.settledAmount, maxFeePercent)
}

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000)

// Whole days from `from` to `to` (negative when `to` is earlier).
export function daysFrom(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from)
}

export function withinWindow(a: string, b: string, days: number): boolean {
  return Math.abs(daysFrom(a, b)) <= days
}

export function sumAmounts(amounts: readonly string[]): string {
  return toAmount(amounts.reduce((sum, value) => sum.plus(value), dec('0')))
}

// "today", "1 day", "3 days · over 2 days".
export function ageWords(days: number, flagAfterDays: number): string {
  const base = days <= 0 ? 'today' : days === 1 ? '1 day' : `${days} days`
  return days > flagAfterDays ? `${base} · over ${flagAfterDays} days` : base
}

// The best split: 2 or 3 of `lines` (one sender's) that add up to `target` exactly.
export function findSplit<T extends { id: string; amount: string }>(
  lines: readonly T[],
  target: string,
): T[] | null {
  const goal = dec(target)
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i] as T
      const b = lines[j] as T
      if (dec(a.amount).plus(b.amount).equals(goal)) return [a, b]
    }
  }
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      for (let k = j + 1; k < lines.length; k++) {
        const trio = [lines[i], lines[j], lines[k]] as T[]
        if (sumAmounts(trio.map((line) => line.amount)) === toAmount(goal)) return trio
      }
    }
  }
  return null
}
