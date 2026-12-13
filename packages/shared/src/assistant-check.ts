// What the booking assistant may put in a reply (spec: "Prices come only from check_availability"),
// checked before anything is sent. Strict on purpose: a guest must never read a price, a number or
// a link the hotel didn't give. Links: only the booking link built in this turn or one in the
// hotel's own facts (else `unsure`). Money: any amount with a currency mark or word (₦, N, NGN,
// naira, $, £, €, k, thousand, million…) must equal a total the quote returned this turn; any other
// number of 4+ digits or with thousands separators must be such a total, a number from this turn's
// tool inputs (a year) or one in the hotel's facts (its phone, its address); and a currency word
// left over without a quoted amount blocks too (else `price_check`).
import { normalizePhone } from './guests.ts'
import { dec } from './money.ts'

export type ReplyAllowed = {
  // The quote's totals this turn, as decimal strings ("357000.00").
  totals: readonly string[]
  // Numbers from this turn's tool inputs (dates' years, guests) and the hotel's facts.
  numbers: readonly string[]
  // The booking links built this turn and links in the hotel's facts.
  urls: readonly string[]
  // The hotel's phones (phonesIn its facts), however the reply writes them.
  phones: readonly string[]
}

export type ReplyProblem = 'price_check' | 'unsure'

const URL = /\bhttps?:\/\/[^\s<>"'`]+|\bwww\.[^\s<>"'`]+/gi
// A number: thousands-separated (comma, space, no-break space) or plain, with any decimals.
const NUMBER = /\d{1,3}(?:(?:,|[   ])\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g
const BEFORE = /(?:₦|\$|£|€|(?:^|[^A-Za-z])N|\bNGN|\bUSD|\bGBP|\bEUR)\s*:?\s*$/i
// "k", "thousand naira", "naira": a multiplier, a currency word, or both.
const AFTER =
  /^\s*(k|m|bn|thousand|million|billion)?\b(?:\s*(?:naira|ngn|kobo|dollars?|pounds?|euros?|usd|gbp|eur)\b)?/i
const MONEY_WORDS =
  /[₦$£€]|\b(NGN|USD|GBP|EUR|naira|kobo|thousand|million|billion|dollars?|pounds?|euros?)\b|\d\s*(k|m|bn)\b/i
const MULTIPLIER: Record<string, string> = {
  k: '1000',
  thousand: '1000',
  m: '1000000',
  million: '1000000',
  bn: '1000000000',
  billion: '1000000000',
}

// A phone number as people write it: "0803 456 7890", "+234 803-456-7890", "(0803) 456 7890".
const PHONE = /(?:\+|\b)\(?\d[\d ()\-\u00a0]{6,}\d\b/g

const phoneDigits = (value: string) => digitsOf(normalizePhone(value) ?? value)

// The phones in a text (the hotel's facts), as digits in E.164 where it can tell.
export function phonesIn(text: string): string[] {
  return [...text.replace(URL, ' ').matchAll(PHONE)].map((m) => phoneDigits(m[0]))
}

const trimUrl = (url: string) => url.replace(/[.,;:!?)\]]+$/, '')
const digitsOf = (value: string) => value.replace(/\D/g, '')

// Every link in a text, without trailing punctuation.
export function urlsIn(text: string): string[] {
  return [...text.matchAll(URL)].map((m) => trimUrl(m[0]))
}

// Every number in a text, as written ("0803", "357,000", "2026").
export function numbersIn(text: string): string[] {
  return [...text.replace(URL, ' ').matchAll(NUMBER)].map((m) => m[0])
}

function sameTotal(value: string, totals: readonly string[]): boolean {
  const amount = dec(value)
  return totals.some((total) => dec(total).equals(amount))
}

export function replyProblem(text: string, allowed: ReplyAllowed): ReplyProblem | null {
  if (urlsIn(text).some((url) => !allowed.urls.includes(url))) return 'unsure'
  let rest = text
    .replace(URL, ' ')
    .replace(PHONE, (phone) => (allowed.phones.includes(phoneDigits(phone)) ? ' ' : phone))
  const known = new Set(allowed.numbers.map(digitsOf))
  const blanks: [number, number][] = []
  for (const match of rest.matchAll(NUMBER)) {
    const start = match.index ?? 0
    const end = start + match[0].length
    const plain = match[0].replace(/[ ,  ]/g, '')
    const before = BEFORE.exec(rest.slice(Math.max(0, start - 6), start))
    const tail = AFTER.exec(rest.slice(end, end + 20))
    const after = tail?.[0].trim() ? tail : null
    if (before || after) {
      const factor = MULTIPLIER[(after?.[1] ?? '').toLowerCase()] ?? '1'
      if (!sameTotal(dec(plain).times(factor).toFixed(2), allowed.totals)) return 'price_check'
      blanks.push([start - (before?.[0].length ?? 0), end + (after?.[0].length ?? 0)])
      continue
    }
    const separated = plain !== match[0]
    if (digitsOf(plain).length < 4 && !separated) continue
    if (sameTotal(plain, allowed.totals) || known.has(digitsOf(match[0]))) continue
    return 'price_check'
  }
  // The quoted amounts with their marks are fine; any currency mark or word left isn't.
  for (const [from, to] of blanks.reverse()) {
    rest = `${rest.slice(0, Math.max(0, from))} ${rest.slice(to)}`
  }
  return MONEY_WORDS.test(rest) ? 'price_check' : null
}
