// The payment lines' rules without the screen (Take payment, check-out, walk-in): a new line and
// what it starts with, what goes to payments.take, and every problem on a line at once, each on its
// own field (fix brief D1, D2, D3, D18; steps-to-cut 4). Pure, so it is tested without a browser.
import { dec, newId, type PaymentLineInput, type PaymentOptions, toAmount } from '@vento/shared'
import {
  amountFor,
  clean,
  currencyOf,
  farAbove,
  isPaystackLine,
  type Line,
  type LineFigures,
  leftFor,
  linesFigures,
  naira,
  type TenderKey,
  tendersOf,
} from './format'

const LAST_KEY = 'vento.lastTender'

export function lastTender(): TenderKey | null {
  try {
    return (localStorage.getItem(LAST_KEY) as TenderKey | null) ?? null
  } catch {
    return null
  }
}

export function rememberTender(tender: TenderKey) {
  try {
    localStorage.setItem(LAST_KEY, tender)
  } catch {
    // Storage blocked: cash next time.
  }
}

// `amountNgn` is what the line starts with in naira; a foreign cash line shows it at the day's rate.
export function newLine(
  options: PaymentOptions | undefined,
  amountNgn: string,
  online = true,
): Line {
  // Offline there's no Card (Paystack needs a connection), even if it was used last.
  const tenders = options ? tendersOf(options, online) : []
  const last = lastTender()
  const tender = last && tenders.includes(last) ? last : (tenders[0] ?? 'cash')
  const terminal = options?.pos.terminals[0]?.id ?? ''
  return {
    id: newId(),
    tender,
    amount: amountNgn ? amountFor(tender, amountNgn, options) : '',
    reference: '',
    terminalId: terminal,
    tendered: '',
    sender: '',
    market: false,
    marketReason: '',
    manual: false,
  }
}

// The lines as payments.take wants them. A Card line is Paystack's and never goes to payments.take
// (nor into the offline outbox): callers move it to its fallback first (withoutCard). Naira cash
// sends what goes on the folio: with Tendered filled, cash over what is owed is change (fix brief D3).
export function toInput(
  lines: readonly Line[],
  figures?: readonly LineFigures[],
): PaymentLineInput[] {
  return lines.map((line, index) => {
    if (line.tender === 'card') throw new Error('A card line is taken through Paystack')
    const currency = currencyOf(line.tender)
    const method = line.tender.startsWith('cash')
      ? 'cash'
      : (line.tender as 'bank_transfer' | 'pos_terminal')
    const applied = line.tender === 'cash' ? figures?.[index]?.appliedNgn : undefined
    // Bug report P3-10: what the guest handed over for naira cash, so the posting shows it and the
    // change given (the server refuses it below the amount).
    const tendered =
      line.tender === 'cash' && /^\d{1,12}(\.\d{1,2})?$/.test(clean(line.tendered))
        ? toAmount(clean(line.tendered))
        : undefined
    // Round 2 N1: foreign cash says what it pays on the folio, and the server gives the rest as
    // change; only Keep as credit, chosen by the person, keeps it all on the folio.
    const foreign = method === 'cash' && currency !== 'NGN' ? figures?.[index] : undefined
    const kept =
      foreign !== undefined &&
      dec(foreign.excessNgn).greaterThan(0) &&
      line.credit === foreign.excessNgn
    const cover =
      foreign && !kept && dec(foreign.appliedNgn).greaterThan(0) ? foreign.appliedNgn : undefined
    return {
      id: line.id,
      method,
      currency,
      amount: applied ?? toAmount(clean(line.amount) || '0'),
      ...(cover ? { coverNgn: cover } : {}),
      ...(tendered && dec(tendered).greaterThan(0) ? { tenderedNgn: tendered } : {}),
      ...(kept ? { keepAsCredit: true } : {}),
      ...(method === 'pos_terminal'
        ? { posTerminalId: line.terminalId, reference: line.reference }
        : {}),
      ...(method === 'bank_transfer'
        ? { reference: line.reference, senderName: line.sender || undefined }
        : {}),
      ...(line.market ? { fxSource: 'market' as const, marketReason: line.marketReason } : {}),
    }
  })
}

// The fields of a line a problem can sit on (fix brief D18: the RRN's on the RRN, not on Amount).
export type LineField = 'amount' | 'tendered' | 'reference' | 'marketReason'
export type LineProblems = Partial<Record<LineField, string>>

// Everything missing on a line at once, each on its own field, in the spec's words. A Paystack
// line needs only its amount.
export function lineProblems(
  line: Line,
  figures: LineFigures | undefined,
  paystack = false,
): LineProblems {
  const out: LineProblems = {}
  const amount = clean(line.amount)
  const amountOk = /^\d{1,12}(\.\d{1,2})?$/.test(amount) && dec(amount).greaterThan(0)
  if (!amountOk) out.amount = 'Enter an amount above ₦0.00.'
  if (paystack) {
    if (amountOk && dec(amount).lessThan(100)) out.amount = 'Enter at least ₦100.00 for Paystack.'
    return out
  }
  if (line.tender === 'cash' && line.tendered.trim()) {
    const tendered = clean(line.tendered)
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(tendered)) {
      out.tendered = 'Enter what the guest handed over, or leave it empty.'
    } else if (amountOk && figures && dec(tendered).lessThan(figures.appliedNgn)) {
      // Fix brief D2: less handed over than is taken.
      out.tendered = `That's less than ${naira(figures.appliedNgn)}. Enter what the guest handed over.`
    }
  }
  if (line.tender === 'pos_terminal') {
    if (!line.terminalId) out.reference = 'Pick a terminal.'
    else if (!/^\d{12}$/.test(line.reference.replace(/\s/g, '')))
      out.reference = 'Enter the 12-digit RRN from the slip.'
  }
  if (line.tender === 'bank_transfer' && !/^[A-Za-z0-9\s-]{6,40}$/.test(line.reference.trim())) {
    out.reference = "Enter the transfer's session reference."
  }
  if (line.market && !line.marketReason.trim())
    out.marketReason = 'Say why the market rate is used.'
  if (amountOk && figures && !out.amount) {
    // Fix brief D3: never a credit by accident; D1: never far more change than is owed by accident.
    if (dec(figures.excessNgn).greaterThan(0) && line.credit !== figures.excessNgn) {
      // Round 2 N1: the same choice for cash in every currency.
      out.amount = line.tender.startsWith('cash')
        ? 'Give the extra back as change, or keep it as credit.'
        : 'Lower the amount, or keep the extra as credit.'
    } else if (farAbove(figures) && line.bigChange !== figures.changeNgn) {
      out.amount = 'Check the amount, or confirm the change to give.'
    }
  }
  return out
}

// Whether a line is over the amount due with neither Give change nor Keep as credit chosen yet
// (Paystack's lines have no such choice).
export function excessUndecided(
  lines: readonly Line[],
  figures: readonly LineFigures[],
  options: PaymentOptions | undefined,
  online: boolean,
): boolean {
  return lines.some((line, index) => {
    const excess = figures[index]?.excessNgn ?? '0'
    return (
      dec(excess).greaterThan(0) && line.credit !== excess && !isPaystackLine(line, options, online)
    )
  })
}

// Every line's problems against what the payment is for.
export function linesProblems(
  lines: readonly Line[],
  options: PaymentOptions | undefined,
  balance: string,
  target: string,
  online: boolean,
): Record<string, LineProblems> {
  const figures = linesFigures(lines, options, balance, target)
  return Object.fromEntries(
    lines.map((line, index) => [
      line.id,
      lineProblems(line, figures[index], isPaystackLine(line, options, online)),
    ]),
  )
}

// The first problem in line order, for a summary line.
export function firstProblem(problems: Record<string, LineProblems>): string | undefined {
  for (const found of Object.values(problems)) {
    const first = found.amount ?? found.tendered ?? found.reference ?? found.marketReason
    if (first) return first
  }
  return undefined
}

// The first line's amount: what is suggested when above ₦0, else empty. Take deposit with no
// deposit due suggests '' (owner, 26 Dec 2026: it crashed the page on dec('')).
export function firstAmount(suggested: string): string {
  const amount = suggested.trim()
  return amount && dec(amount).greaterThan(0) ? toAmount(amount) : ''
}

// Steps-to-cut 4: a second method starts with what the first leaves owed, in its own currency.
// What the lines add up to as they're filled in: the deposit still due while there is one (retest
// R-2), else the target (the stay left for a deposit, the balance or what's due at check-out).
export function addsUpTo(
  deposit: { due: string; stayLeft: string } | undefined,
  target: string,
): string {
  return deposit && dec(deposit.due).greaterThan(0) ? toAmount(dec(deposit.due)) : target
}

export function nextLine(
  lines: readonly Line[],
  options: PaymentOptions,
  target: string,
  online: boolean,
): Line {
  return newLine(options, leftFor(lines, options, target), online)
}
