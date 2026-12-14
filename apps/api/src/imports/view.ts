// How an import job reads: the sheet's preview and result, and the Imports segment's rows.
import {
  IMPORT_UNDO_HOURS,
  type ImportJobView,
  type ImportKind,
  type StatementMapping,
} from '@vento/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { bankAccounts } from '../db/schema/finance.ts'
import { type importJobs, importRows } from '../db/schema/matching.ts'
import type { Reader } from '../folios/context.ts'
import { senderWords, shortAccount } from '../matching/pool.ts'
import type { NormalizedLine } from '../matching/statements.ts'
import { type Access, can } from '../tenancy/access.ts'

export type JobRow = typeof importJobs.$inferSelect

export type JobCounts = {
  credits: number
  debits: number
  moneyOut: number
  declined: number
  duplicates: number
}

export async function jobViews(
  db: Reader,
  access: Access,
  jobs: readonly JobRow[],
): Promise<ImportJobView[]> {
  if (jobs.length === 0) return []
  const ids = jobs.map((job) => job.id)
  const accountIds = jobs.map((job) => job.bankAccountId).filter((id): id is string => Boolean(id))
  // One after another: callers may run this inside their transaction (one client).
  const accounts = accountIds.length
    ? await db.select().from(bankAccounts).where(inArray(bankAccounts.id, accountIds))
    : []
  const spans = await db
    .select({
      jobId: importRows.jobId,
      from: sql<string | null>`min(${importRows.normalized}->>'date')`,
      to: sql<string | null>`max(${importRows.normalized}->>'date')`,
    })
    .from(importRows)
    .where(and(inArray(importRows.jobId, ids), sql`${importRows.normalized} is not null`))
    .groupBy(importRows.jobId)
  const previews = await db
    .select({
      jobId: importRows.jobId,
      rowNumber: importRows.rowNumber,
      normalized: importRows.normalized,
    })
    .from(importRows)
    .where(and(inArray(importRows.jobId, ids), inArray(importRows.status, ['valid', 'applied'])))
    .orderBy(asc(importRows.rowNumber))
    .limit(ids.length === 1 ? 10 : 0)
  const problems = await db
    .select({
      jobId: importRows.jobId,
      rowNumber: importRows.rowNumber,
      errors: importRows.errors,
    })
    .from(importRows)
    .where(and(inArray(importRows.jobId, ids), eq(importRows.status, 'invalid')))
    .orderBy(asc(importRows.rowNumber))
    .limit(ids.length === 1 ? 50 : 0)
  const now = Date.now()
  return jobs.map((job) => {
    const account = accounts.find((a) => a.id === job.bankAccountId)
    const span = spans.find((s) => s.jobId === job.id)
    const counts = (job.counts ?? {}) as Partial<JobCounts>
    const within =
      job.appliedAt !== null && now - job.appliedAt.getTime() < IMPORT_UNDO_HOURS * 3600_000
    return {
      id: job.id,
      // Statement jobs only (loadJob and the list filter on these kinds).
      kind: job.kind as ImportKind,
      status: job.status === 'validated' ? 'previewed' : job.status,
      source: account
        ? shortAccount(account.bankName, account.accountNumber.slice(-4))
        : `${job.provider ?? 'Terminal'} report`,
      bankAccountId: job.bankAccountId,
      provider: job.provider,
      fileName: job.fileName,
      at: job.createdAt.toISOString(),
      byName: job.createdByName,
      from: span?.from ?? null,
      to: span?.to ?? null,
      headers: job.headers,
      mapping:
        job.status === 'uploaded' ? null : ((job.mapping as StatementMapping | null) ?? null),
      proposed:
        job.status === 'uploaded' ? ((job.mapping as ImportJobView['proposed']) ?? null) : null,
      mappingRemembered: job.mappingRemembered,
      headersChanged: job.headersChanged,
      duplicateOf: null,
      counts: {
        rows: job.rowCount,
        credits: counts.credits ?? 0,
        debits: counts.debits ?? 0,
        moneyOut: counts.moneyOut ?? 0,
        declined: counts.declined ?? 0,
        duplicates: counts.duplicates ?? 0,
        problems: job.errorCount,
      },
      preview: previews
        .filter((p) => p.jobId === job.id)
        .map((p) => {
          const line = p.normalized as NormalizedLine
          return {
            row: p.rowNumber,
            date: line.date,
            from:
              line.kind === 'terminal'
                ? `POS · ${line.narration}`
                : line.direction === 'out'
                  ? `Money out · ${line.narration}`
                  : `Transfer · ${senderWords(line.narration)}`,
            reference: line.reference ?? line.rrn,
            amount: line.amount,
          }
        }),
      errors: problems
        .filter((p) => p.jobId === job.id)
        .flatMap((p) =>
          (p.errors ?? []).map((e) => ({ row: p.rowNumber, field: e.field, message: e.message })),
        ),
      result: (job.result as ImportJobView['result']) ?? null,
      canUndo:
        job.status === 'applied' && within && can(access, 'payment.match') && !access.deviceId,
      undoneReason: job.undoReason,
    }
  })
}

export async function jobView(db: Reader, access: Access, job: JobRow): Promise<ImportJobView> {
  const [view] = await jobViews(db, access, [job])
  if (!view) throw new Error('import view missing')
  return view
}
