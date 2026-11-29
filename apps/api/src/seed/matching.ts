// The demo's payment matching (spec: stage-1-payment-matching.md, "Demo seed"), through the import
// services as Kunle Ade at 08:30 on D: the Zenith ••••4471 statement for D−3 to D−1 (Mrs Okafor's
// deposit matched by its reference; A.B. Trading unmatched for 3 days; Balogun on the account
// Kora Ikeja GRA shares) and the Moniepoint report for D−1 (Mr Shittu's card deposit matched by its
// RRN; the Calabash ₦71,050.00 with no desk payment). Brick 10's payments are otherwise unchanged.
import type { ImportJobView, StatementMapping } from '@vento/shared'
import { newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { applyImport } from '../imports/apply.ts'
import { createImport, saveMapping } from '../imports/create.ts'
import type { Access } from '../tenancy/access.ts'
import {
  fixtureName,
  MONIEPOINT_MAPPING,
  moniepointReportCsv,
  ZENITH_CSV_MAPPING,
  zenithStatementCsv,
} from './statements.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

export type MatchingSeedContext = {
  organizationId: string
  businessDate: string
  vi: string
  kunle: Access
}

// One file through the import sheet's steps: upload, columns, apply.
export async function importFile(
  database: Database,
  who: Access,
  file: {
    propertyId: string
    kind: 'bank_statement' | 'terminal_report'
    bankAccountId?: string
    provider?: string
    fileName: string
    bytes: Buffer
    mapping: StatementMapping
    skipProblems?: boolean
  },
): Promise<ImportJobView> {
  const content = file.bytes.toString('base64')
  const created = await createImport(database, who, undefined, {
    propertyId: file.propertyId,
    kind: file.kind,
    ...(file.bankAccountId ? { bankAccountId: file.bankAccountId } : {}),
    ...(file.provider ? { provider: file.provider } : {}),
    fileName: file.fileName,
    content,
  })
  const previewed =
    created.status === 'uploaded'
      ? await saveMapping(database, who, { jobId: created.id, mapping: file.mapping, content })
      : created
  return applyImport(database, who, {
    idempotencyKey: newId(),
    jobId: previewed.id,
    skipProblems: file.skipProblems ?? false,
  })
}

export async function zenithAccount(tx: Tx, organizationId: string) {
  const [account] = await tx
    .select({ id: bankAccounts.id })
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.organizationId, organizationId),
        eq(bankAccounts.accountNumber, '0123454471'),
      ),
    )
  if (!account) throw new Error('The demo needs Zenith ••••4471')
  return account.id
}

export async function seedMatching(tx: Tx, context: MatchingSeedContext): Promise<string[]> {
  const D = context.businessDate
  const kunle: Access = { ...context.kunle, allProperties: true }
  const zenith = await zenithAccount(tx, context.organizationId)
  await importFile(db(tx), kunle, {
    propertyId: context.vi,
    kind: 'bank_statement',
    bankAccountId: zenith,
    fileName: `zenith-4471-statement-${D}.csv`,
    bytes: Buffer.from(zenithStatementCsv(D), 'utf8'),
    mapping: ZENITH_CSV_MAPPING,
  })
  await importFile(db(tx), kunle, {
    propertyId: context.vi,
    kind: 'terminal_report',
    provider: 'Moniepoint',
    fileName: `moniepoint-report-${D}.csv`,
    bytes: Buffer.from(moniepointReportCsv(D), 'utf8'),
    mapping: MONIEPOINT_MAPPING,
  })
  return [
    `Matching (as Kunle): Cash › Matching shows A.B. Trading ₦92,000.00 over 2 days and Balogun "Shared with Kora Ikeja GRA"; Mrs Okafor's and Mr Shittu's deposits matched automatically. Upload apps/api/src/seed/files/${fixtureName(D)} (Import statement › Zenith ••••4471)`,
  ]
}
