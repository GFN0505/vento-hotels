// Test helpers for payment matching: statement and report files in the seed's layouts, imported
// through the HTTP flow the import sheet uses (upload, columns, apply).
import { type ImportJobView, newId } from '@vento/shared'
import { toCsv } from '../imports/csv.ts'
import { rpc } from '../reservations/change/testing.ts'
import { MONIEPOINT_MAPPING, ZENITH_CSV_MAPPING } from '../seed/statements.ts'
import type { Person } from '../tenancy/testing.ts'
import type { createTestApp } from '../test/harness.ts'

type TestApp = ReturnType<typeof createTestApp>

export type BankRow = {
  date: string
  narration: string
  reference?: string
  credit?: string
  debit?: string
  balance?: string
}

const dmy = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`

export const statementCsv = (rows: BankRow[]) =>
  toCsv([
    ['Date', 'Narration', 'Reference', 'Withdrawals', 'Lodgements', 'Balance'],
    ...rows.map((r) => [
      dmy(r.date),
      r.narration,
      r.reference ?? '',
      r.debit ?? '',
      r.credit ?? '',
      r.balance ?? '',
    ]),
  ])

export type ReportRow = {
  at: string
  terminalId: string
  rrn: string
  amount: string
  fee?: string
  settled?: string
  status?: string
}

export const reportCsv = (rows: ReportRow[]) =>
  toCsv([
    ['Transaction Date', 'Terminal ID', 'RRN', 'Card', 'Amount', 'Fee', 'Settled Amount', 'Status'],
    ...rows.map((r) => [
      `${dmy(r.at.slice(0, 10))} ${r.at.slice(11, 16)}`,
      r.terminalId,
      r.rrn,
      '539983******4417',
      r.amount,
      r.fee ?? '',
      r.settled ?? '',
      r.status ?? 'Successful',
    ]),
  ])

export async function importFile(
  t: TestApp,
  who: Person,
  file: {
    propertyId: string
    kind: 'bank_statement' | 'terminal_report'
    bankAccountId?: string
    provider?: string
    csv: string
    skipProblems?: boolean
  },
) {
  const content = Buffer.from(file.csv, 'utf8').toString('base64')
  const created = await rpc<ImportJobView>(t, who.cookie, 'imports/statement/create', {
    propertyId: file.propertyId,
    kind: file.kind,
    ...(file.bankAccountId ? { bankAccountId: file.bankAccountId } : {}),
    ...(file.provider ? { provider: file.provider } : {}),
    fileName: 'statement.csv',
    content,
  })
  if (created.status !== 200) return { created, previewed: created, applied: created }
  const previewed =
    created.data.status === 'uploaded'
      ? await rpc<ImportJobView>(t, who.cookie, 'imports/statement/mapping', {
          jobId: created.data.id,
          mapping: file.kind === 'bank_statement' ? ZENITH_CSV_MAPPING : MONIEPOINT_MAPPING,
          content,
        })
      : created
  const applied = await rpc<ImportJobView>(t, who.cookie, 'imports/apply', {
    idempotencyKey: newId(),
    jobId: created.data.id,
    skipProblems: file.skipProblems ?? false,
  })
  return { created, previewed, applied }
}

// A different 18-digit session reference each call.
let seed = 100004251125000000n
export const nextReference = () => String(++seed)
