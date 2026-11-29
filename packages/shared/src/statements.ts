// Statement imports (spec: stage-1-payment-matching.md, "Import"; the data-import skill): the two
// kinds this brick brings, the column mapping remembered per bank account or terminal provider, and
// the guesses the Columns step starts from. The mapping never offers a card number, expiry or
// cardholder field: a column nobody maps is dropped when the file is parsed and never stored.
import { z } from 'zod'

export const IMPORT_KINDS = ['bank_statement', 'terminal_report'] as const
export type ImportKind = (typeof IMPORT_KINDS)[number]
export const importKindSchema = z.enum(IMPORT_KINDS)

// Ambiguous formats are never guessed: the person picks one.
export const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MMM-YYYY'] as const
export type DateFormat = (typeof DATE_FORMATS)[number]
export const dateFormatSchema = z.enum(DATE_FORMATS)

const header = z.string().min(1).max(120)
const optionalHeader = header.nullable().default(null)

export const bankMappingSchema = z
  .object({
    kind: z.literal('bank_statement'),
    date: header,
    dateFormat: dateFormatSchema,
    narration: header,
    // One column for money in (and one for money out), or one signed Amount column.
    amountMode: z.enum(['split', 'signed']),
    amountIn: optionalHeader,
    amountOut: optionalHeader,
    amount: optionalHeader,
    moneyInIs: z.enum(['positive', 'negative']).default('positive'),
    reference: optionalHeader,
    balance: optionalHeader,
    valueDate: optionalHeader,
  })
  .superRefine((value, ctx) => {
    if (value.amountMode === 'split' && !value.amountIn) {
      ctx.addIssue({
        code: 'custom',
        path: ['amountIn'],
        message: 'Choose the column for Amount in.',
      })
    }
    if (value.amountMode === 'signed' && !value.amount) {
      ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Choose the column for Amount.' })
    }
  })
export type BankMapping = z.infer<typeof bankMappingSchema>

export const terminalMappingSchema = z.object({
  kind: z.literal('terminal_report'),
  dateTime: header,
  dateFormat: dateFormatSchema,
  terminalId: header,
  rrn: header,
  amount: header,
  fee: optionalHeader,
  settled: optionalHeader,
  status: optionalHeader,
  // Status values that mean the card payment went through ("Successful", "Approved").
  successValues: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
})
export type TerminalMapping = z.infer<typeof terminalMappingSchema>

export const statementMappingSchema = z.union([bankMappingSchema, terminalMappingSchema])
export type StatementMapping = z.infer<typeof statementMappingSchema>

export const MAPPING_FIELD_LABELS: Record<string, string> = {
  date: 'Date',
  dateFormat: 'Date format',
  narration: 'Narration',
  amountIn: 'Amount in',
  amountOut: 'Amount out',
  amount: 'Amount',
  moneyInIs: 'Money in is',
  reference: 'Reference',
  balance: 'Balance',
  valueDate: 'Value date',
  dateTime: 'Date and time',
  terminalId: 'Terminal ID',
  rrn: 'RRN',
  fee: 'Fee',
  settled: 'Settled amount',
  status: 'Status',
  successValues: 'Successful means',
}

const has = (name: string, ...words: string[]) => {
  const lower = name.toLowerCase()
  return words.some((word) => lower.includes(word))
}
const pick = (
  headers: readonly string[],
  test: (header: string) => boolean,
  taken: Set<string>,
) => {
  const found = headers.find((h) => !taken.has(h) && test(h)) ?? null
  if (found) taken.add(found)
  return found
}

// The Columns step's starting point, from the header names; the date format is left to the person
// unless every sample is unambiguous (a 4-digit year first, or a month name).
export function guessBankMapping(
  headers: readonly string[],
  samples: readonly string[] = [],
): Partial<BankMapping> {
  const taken = new Set<string>()
  const valueDate = pick(headers, (h) => has(h, 'value'), taken)
  const date = pick(headers, (h) => has(h, 'date', 'posted'), taken)
  const amountIn = pick(
    headers,
    (h) => has(h, 'credit', 'lodgement', 'deposit', 'money in', 'paid in'),
    taken,
  )
  const amountOut = pick(
    headers,
    (h) => has(h, 'debit', 'withdrawal', 'money out', 'paid out'),
    taken,
  )
  const balance = pick(headers, (h) => has(h, 'balance'), taken)
  const reference = pick(headers, (h) => has(h, 'reference', 'ref', 'session'), taken)
  const narration = pick(
    headers,
    (h) => has(h, 'narration', 'description', 'details', 'remark', 'particular'),
    taken,
  )
  const amount = amountIn ? null : pick(headers, (h) => has(h, 'amount'), taken)
  return {
    kind: 'bank_statement',
    ...(date ? { date } : {}),
    ...withFormat(samples),
    ...(narration ? { narration } : {}),
    amountMode: amountIn || !amount ? 'split' : 'signed',
    amountIn,
    amountOut,
    amount,
    moneyInIs: 'positive',
    reference,
    balance,
    valueDate,
  }
}

export function guessTerminalMapping(
  headers: readonly string[],
  samples: readonly string[] = [],
): Partial<TerminalMapping> {
  const taken = new Set<string>()
  const terminalId = pick(headers, (h) => has(h, 'terminal', 'tid'), taken)
  const rrn = pick(headers, (h) => has(h, 'rrn', 'retrieval'), taken)
  const settled = pick(headers, (h) => has(h, 'settled', 'net'), taken)
  const fee = pick(headers, (h) => has(h, 'fee', 'charge'), taken)
  const amount = pick(headers, (h) => has(h, 'amount', 'gross'), taken)
  const dateTime = pick(headers, (h) => has(h, 'date', 'time'), taken)
  const status = pick(headers, (h) => has(h, 'status', 'response'), taken)
  return {
    kind: 'terminal_report',
    ...(dateTime ? { dateTime } : {}),
    ...withFormat(samples),
    ...(terminalId ? { terminalId } : {}),
    ...(rrn ? { rrn } : {}),
    ...(amount ? { amount } : {}),
    fee,
    settled,
    status,
    successValues: status ? ['Successful', 'Approved', 'Success'] : [],
  }
}

const withFormat = (samples: readonly string[]): { dateFormat?: DateFormat } => {
  const format = guessDateFormat(samples)
  return format ? { dateFormat: format } : {}
}

function guessDateFormat(samples: readonly string[]): DateFormat | undefined {
  const values = samples.map((s) => s.trim()).filter(Boolean)
  if (values.length === 0) return undefined
  if (values.every((v) => /^\d{4}-\d{2}-\d{2}/.test(v))) return 'YYYY-MM-DD'
  if (values.every((v) => /^\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4}/.test(v))) return 'DD-MMM-YYYY'
  return undefined
}
