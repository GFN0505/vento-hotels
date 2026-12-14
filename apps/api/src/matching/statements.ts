// The two statement kinds (spec: "Import"): from a parsed row and the person's column mapping to the
// line as it will be stored, or the row's problems. Bank statements keep credits, and debits too
// when the group has finance on (Stage 5 brick 7: money out, `direction` out; skipped otherwise);
// terminal reports keep successful card payments of registered terminals of the picked provider,
// routed to the terminal's hotel. Only mapped fields are kept (`raw`); a card number column can't
// be mapped, so it is never read past the parser.
import { createHash } from 'node:crypto'
import {
  addDays,
  type BankMapping,
  dec,
  normaliseReference,
  type StatementMapping,
  type TerminalMapping,
} from '@vento/shared'
import type { Grid } from '../imports/parse.ts'
import { parseAmount, parseDate } from '../imports/parse.ts'

export type NormalizedLine = {
  kind: 'bank' | 'terminal'
  // Stage 5 brick 7: a debit is `out` (absent on rows validated before it: `in`).
  direction?: 'in' | 'out'
  date: string
  time: string | null
  valueDate: string | null
  currency: string
  amount: string
  fee: string | null
  settledAmount: string | null
  narration: string
  reference: string | null
  rrn: string | null
  balanceAfter: string | null
  posTerminalId: string | null
  propertyId: string | null
  fingerprint: string
}

export type RowError = { field: string | null; message: string }
export type ValidatedRow = {
  rowNumber: number
  raw: Record<string, string>
  normalized: NormalizedLine | null
  status: 'valid' | 'invalid' | 'skipped'
  skippedAs: 'debit' | 'declined' | null
  errors: RowError[]
}

export type Terminal = {
  id: string
  terminalId: string
  provider: string
  propertyId: string
  hotelName: string
}

export type KindContext = {
  businessDate: string
  // Bank: the account and its currency.
  bankAccountId: string | null
  currency: string
  // Terminal: the picked provider, the group's terminals by TID, and the hotels the importer has.
  provider: string | null
  terminals: Map<string, Terminal>
  canAccess: (propertyId: string) => boolean
  // Stage 5 brick 7: keep debits (finance on), and the account's signed months (refused).
  debits?: boolean
  signedMonths?: ReadonlySet<string>
}

const mappedFields = (mapping: StatementMapping): [string, string][] =>
  Object.entries(mapping).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === 'string' &&
      !['kind', 'dateFormat', 'amountMode', 'moneyInIs'].includes(entry[0]),
  )

// The mapped cells only: everything else in the row is dropped here.
export function rawOf(
  cells: Record<string, string>,
  mapping: StatementMapping,
): Record<string, string> {
  return Object.fromEntries(
    mappedFields(mapping).map(([field, header]) => [field, cells[header] ?? '']),
  )
}

const rowError = (row: number, field: string | null, message: string): RowError => ({
  field,
  message: `Row ${row}: ${message}`,
})

function dateOf(
  row: number,
  raw: Record<string, string>,
  field: string,
  mapping: StatementMapping,
  ctx: KindContext,
  errors: RowError[],
) {
  const text = raw[field] ?? ''
  const parsed = parseDate(text, mapping.dateFormat)
  if (!parsed) {
    errors.push(
      rowError(
        row,
        field,
        `date ${text || '(empty)'} isn't a real date. Fix it in the file or skip the row.`,
      ),
    )
    return null
  }
  if (parsed.date > addDays(ctx.businessDate, 1)) {
    errors.push(
      rowError(row, field, `date ${text} is in the future. Fix it in the file or skip the row.`),
    )
    return null
  }
  return parsed
}

function amountOf(row: number, raw: Record<string, string>, field: string, errors: RowError[]) {
  const text = raw[field] ?? ''
  const parsed = parseAmount(text)
  if (parsed.ok) return parsed.value
  errors.push(
    rowError(
      row,
      field,
      parsed.reason === 'decimals'
        ? `amount ${text} has more than 2 decimals.`
        : `amount ${text} isn't an amount.`,
    ),
  )
  return null
}

function validateBank(
  rowNumber: number,
  raw: Record<string, string>,
  mapping: BankMapping,
  ctx: KindContext,
): ValidatedRow {
  const errors: RowError[] = []
  const base = { rowNumber, raw, normalized: null, skippedAs: null }
  const when = dateOf(rowNumber, raw, 'date', mapping, ctx, errors)
  let credit: string | null = null
  let debit = false
  if (mapping.amountMode === 'split') {
    const into = amountOf(rowNumber, raw, 'amountIn', errors)
    const out = mapping.amountOut ? amountOf(rowNumber, raw, 'amountOut', errors) : null
    if (into && dec(into).greaterThan(0)) credit = into
    else if ((out && !dec(out).isZero()) || !into || dec(into).isZero()) debit = true
  } else {
    const signed = amountOf(rowNumber, raw, 'amount', errors)
    const value = signed
      ? mapping.moneyInIs === 'negative'
        ? dec(signed).negated()
        : dec(signed)
      : null
    if (value?.greaterThan(0)) credit = value.toFixed(2)
    else debit = true
  }
  const balance = mapping.balance ? amountOf(rowNumber, raw, 'balance', errors) : null
  const valueDate =
    mapping.valueDate && raw.valueDate ? parseDate(raw.valueDate, mapping.dateFormat) : null
  const out = debit ? debitAmount(raw, mapping) : null
  if (when && ctx.signedMonths?.has(when.date.slice(0, 7)) && (credit || (out && ctx.debits))) {
    errors.push(
      rowError(
        rowNumber,
        'date',
        `date ${raw.date ?? ''} is in a month that is signed off. Skip the row.`,
      ),
    )
  }
  if (errors.length) return { ...base, status: 'invalid', errors }
  if (!when || (!credit && !(out && ctx.debits))) {
    return { ...base, status: 'skipped', skippedAs: 'debit', errors }
  }
  return {
    ...base,
    status: 'valid',
    errors,
    normalized: {
      kind: 'bank',
      direction: credit ? 'in' : 'out',
      date: when.date,
      time: when.time,
      valueDate: valueDate?.date ?? null,
      currency: ctx.currency,
      amount: credit ?? (out as string),
      fee: null,
      settledAmount: null,
      narration: (raw.narration ?? '').trim() || '(no narration)',
      reference: (raw.reference ?? '').trim() || null,
      rrn: null,
      balanceAfter: balance,
      posTerminalId: null,
      propertyId: null,
      fingerprint: '',
    },
  }
}

// A debit's amount, positive: the Amount out column, or the signed Amount's money-out side. Null
// for a row with no money either way.
function debitAmount(raw: Record<string, string>, mapping: BankMapping): string | null {
  const text = mapping.amountMode === 'split' ? raw.amountOut : raw.amount
  const parsed = text ? parseAmount(text) : null
  if (!parsed?.ok || !parsed.value) return null
  const value = dec(parsed.value).abs()
  return value.greaterThan(0) ? value.toFixed(2) : null
}

function validateTerminal(
  rowNumber: number,
  raw: Record<string, string>,
  mapping: TerminalMapping,
  ctx: KindContext,
): ValidatedRow {
  const errors: RowError[] = []
  const base = { rowNumber, raw, normalized: null, skippedAs: null }
  if (mapping.status && mapping.successValues.length) {
    const status = (raw.status ?? '').trim().toLowerCase()
    if (!mapping.successValues.some((value) => value.toLowerCase() === status)) {
      return { ...base, status: 'skipped', skippedAs: 'declined', errors }
    }
  }
  const when = dateOf(rowNumber, raw, 'dateTime', mapping, ctx, errors)
  const tid = (raw.terminalId ?? '').trim().toUpperCase()
  const terminal = ctx.terminals.get(tid)
  if (!terminal) {
    errors.push(
      rowError(
        rowNumber,
        'terminalId',
        `terminal ${tid || '(empty)'} isn't registered at any of your hotels. Add it on Settings › Payments or skip the row.`,
      ),
    )
  } else if (!ctx.canAccess(terminal.propertyId)) {
    errors.push(
      rowError(
        rowNumber,
        'terminalId',
        `terminal ${tid} is at ${terminal.hotelName}, which you don't have access to. Skip the row.`,
      ),
    )
  } else if (ctx.provider && terminal.provider.toLowerCase() !== ctx.provider.toLowerCase()) {
    errors.push(
      rowError(
        rowNumber,
        'terminalId',
        `terminal ${tid} is a ${terminal.provider} terminal, not ${ctx.provider}. Skip the row.`,
      ),
    )
  }
  const rrn = (raw.rrn ?? '').replace(/\s/g, '')
  if (!/^[A-Za-z0-9]{6,20}$/.test(rrn))
    errors.push(rowError(rowNumber, 'rrn', `RRN ${rrn || '(empty)'} isn't an RRN.`))
  const gross = amountOf(rowNumber, raw, 'amount', errors)
  const fee = mapping.fee ? amountOf(rowNumber, raw, 'fee', errors) : null
  const settled = mapping.settled ? amountOf(rowNumber, raw, 'settled', errors) : null
  if (gross !== null && !dec(gross).greaterThan(0))
    errors.push(rowError(rowNumber, 'amount', `amount ${raw.amount} isn't a card payment.`))
  if (errors.length || !when || !gross || !terminal) return { ...base, status: 'invalid', errors }
  return {
    ...base,
    status: 'valid',
    errors,
    normalized: {
      kind: 'terminal',
      date: when.date,
      time: when.time,
      valueDate: null,
      currency: 'NGN',
      amount: gross,
      fee,
      settledAmount: settled,
      narration: `${terminal.provider} ${tid}`,
      reference: null,
      rrn,
      balanceAfter: null,
      posTerminalId: terminal.id,
      propertyId: terminal.propertyId,
      fingerprint: '',
    },
  }
}

// Each line's fingerprint: its source, date, amount, narration and reference (or RRN), balance, and its
// position among identical lines on that date in the file (two genuine identical credits stay two).
function fingerprintAll(rows: ValidatedRow[], source: string) {
  const seen = new Map<string, number>()
  for (const row of rows) {
    const line = row.normalized
    if (!line) continue
    const parts = [
      // Credits keep brick 11's fingerprint; a debit's differs from a credit of the same amount.
      line.direction === 'out' ? 'bank-out' : line.kind,
      line.posTerminalId ?? source,
      line.date,
      line.amount,
      // Narration and reference together: one bank's two export layouts put the reference in its
      // own column or at the end of the narration, and the same line must dedupe either way.
      normaliseReference(`${line.narration}${line.reference ?? line.rrn ?? ''}`),
      line.balanceAfter ?? '',
    ].join('|')
    const n = (seen.get(parts) ?? 0) + 1
    seen.set(parts, n)
    line.fingerprint = createHash('sha256').update(`${parts}|${n}`).digest('hex')
  }
}

export function validateRows(
  grid: Grid,
  mapping: StatementMapping,
  ctx: KindContext,
): ValidatedRow[] {
  const rows = grid.rows.map(({ rowNumber, cells }) => {
    const raw = rawOf(cells, mapping)
    return mapping.kind === 'bank_statement'
      ? validateBank(rowNumber, raw, mapping, ctx)
      : validateTerminal(rowNumber, raw, mapping, ctx)
  })
  fingerprintAll(rows, ctx.bankAccountId ?? ctx.provider ?? '')
  return rows
}

// The mapping's required columns are in the file.
export function missingColumn(
  mapping: StatementMapping,
  headers: readonly string[],
): string | null {
  for (const [field, header] of mappedFields(mapping)) {
    if (!headers.includes(header)) return field
  }
  return null
}
